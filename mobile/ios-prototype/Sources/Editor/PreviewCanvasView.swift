import SwiftUI

struct PreviewCanvasView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project
    @State private var lastRenderKey: String = ""
    @State private var snapGuides: CanvasSnapGuides = CanvasSnapGuides()
    @State private var canvasSize: CGSize = CGSize(width: 240, height: 320)

    var body: some View {
        let p = store.palette
        let ratio: CGFloat = project.aspectRatio == "16:9" ? 16.0/9.0 : (project.aspectRatio == "21:9" ? 21.0/9.0 : (project.aspectRatio == "1:1" ? 1.0 : 9.0/16.0))
        let active = store.activeClipsAt(store.playheadSec)
        let base = active.first { $0.kind == .video || $0.kind == .image }
        let overlays = active.filter { ($0.kind == .video || $0.kind == .image) && $0.id != base?.id }
        let texts = active.filter { $0.kind == .text }
        let captions = active.filter { $0.kind == .caption }
        let hasRealMedia = active.contains { $0.mediaAssetId?.hasPrefix("/") == true }

        // Outer full-stage container hosts interactive gizmos unclipped beyond the canvas frame
        // (mirrors desktop NativeInteractionOverlay margin layer so off-edge elements stay visible & grabbable).
        ZStack {
            ZStack {
                // Always fill the full aspect frame (prevents ZStack shrinking tightly around text-only projects!)
                Color(hex: hasRealMedia && store.engineBridge.isEngineReady ? 0x000000 : 0x0A0D12)
                    .opacity(hasRealMedia && store.engineBridge.isEngineReady ? 0.0 : 1.0)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.white.opacity(0.08), lineWidth: 0.75))

            if hasRealMedia && store.engineBridge.isEngineReady {
                MetalSurfaceRepresentable(
                    onAttach: { layer, w, h in store.engineBridge.attach(metalLayer: layer, width: w, height: h) },
                    onResize: { w, h in store.engineBridge.resize(width: w, height: h) }
                )
                .clipShape(RoundedRectangle(cornerRadius: 10))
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

            CanvasSnapGuideOverlay(guides: snapGuides, accent: p.accentPrimary)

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
        .shadow(color: .black.opacity(0.55), radius: 10, y: 4)
        .background(
            GeometryReader { geo in
                Color.clear
                    .onAppear { if geo.size.width > 10 { canvasSize = geo.size } }
                    .onChange(of: geo.size) { _, next in
                        if next.width > 10 { canvasSize = next }
                    }
            }
        )
        .aspectRatio(ratio, contentMode: .fit)
        .padding(8)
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

            ForEach(overlays) { ov in
                let isSel = store.selectedClipId == ov.id
                let ovColor = Color(hex: ov.colorSeedHex)
                CanvasTransformGizmo(
                    clip: ov,
                    isSelected: isSel,
                    canvasSize: canvasSize,
                    accent: p.accentPrimary,
                    onSelect: { store.selectedClipId = ov.id; store.haptic(0) },
                    onEdit: nil,
                    onDelete: { store.selectedClipId = ov.id; store.deleteSelectedClip() },
                    onDuplicate: { store.selectedClipId = ov.id; store.duplicateSelectedClip(toOverlay: true) },
                    onCommitTransform: { nx, ny, ns, nr in
                        store.selectedClipId = ov.id
                        store.updateSelectedTransform(offsetX: nx, offsetY: ny, scale: ns, rotationDeg: nr, label: "Transform Overlay")
                    },
                    onGuidesChanged: { snapGuides = $0 },
                    onSnapHaptic: { store.haptic(0) }
                ) {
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
                    .frame(width: min(canvasSize.width * 0.65, 130), height: min(canvasSize.height * 0.35, 92))
                    .scaleEffect(x: ov.flipX ? -1 : 1, y: ov.flipY ? -1 : 1)
                    .overlay(RoundedRectangle(cornerRadius: 7).stroke(Color.white.opacity(0.22), lineWidth: 0.75))
                }
            }

            ForEach(texts) { t in
                let isSel = store.selectedClipId == t.id
                CanvasTransformGizmo(
                    clip: t,
                    isSelected: isSel,
                    canvasSize: canvasSize,
                    accent: p.accentPrimary,
                    onSelect: { store.selectedClipId = t.id; store.haptic(0) },
                    onEdit: { store.activeSheet = .text },
                    onDelete: { store.selectedClipId = t.id; store.deleteSelectedClip() },
                    onDuplicate: { store.selectedClipId = t.id; store.duplicateSelectedClip(toOverlay: false) },
                    onCommitTransform: { nx, ny, ns, nr in
                        store.selectedClipId = t.id
                        store.updateSelectedTransform(offsetX: nx, offsetY: ny, scale: ns, rotationDeg: nr, label: "Transform Text")
                    },
                    onGuidesChanged: { snapGuides = $0 },
                    onSnapHaptic: { store.haptic(0) }
                ) {
                    styledTextOverlay(t, isSelected: false, accent: p.accentPrimary)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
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
    }

    @ViewBuilder
    private func styledTextOverlay(_ t: Clip, isSelected: Bool, accent: Color) -> some View {
        let styleId = (t.textEffectStyle ?? "none").lowercased()
        let fgColor: Color = {
            if styleId == "gold" { return Color(hex: 0xFCD34D) }
            if styleId == "pill-yellow" { return Color(hex: 0x0B0E12) }
            return Color(hex: t.textColorHex ?? 0xFFFFFF)
        }()
        // Flagship NLE proportional typography: scale relative to real canvas width
        // and constrain inside 86% safe margin so 9:16, 16:9, and fullscreen match.
        let cW = max(120, canvasSize.width)
        let safeW = cW * 0.86
        let sizeNorm = CGFloat(max(0, min(1, ((t.textFontSize ?? 22) - 14) / 26.0)))
        let fontSz = max(9.0, min(32.0, cW * (0.052 + sizeNorm * 0.036)))
        let strokeW = max(1.0, fontSz * 0.095)
        let tracking: CGFloat = styleId == "cinema" ? fontSz * 0.14 : 0
        let hAlign: HorizontalAlignment = t.textAlign == "left" ? .leading : (t.textAlign == "right" ? .trailing : .center)
        let mAlign: TextAlignment = t.textAlign == "left" ? .leading : (t.textAlign == "right" ? .trailing : .center)
        let rawHeadline = t.textContent.isEmpty ? "Title" : t.textContent
        let headline = styleId == "cinema" ? rawHeadline.uppercased() : rawHeadline
        let subtitle = t.textSubtitle ?? ""
        let isTemplateCard = !(t.textTemplateId ?? "").isEmpty
        let padH = max(6, fontSz * 0.52)
        let padV = max(3, fontSz * 0.26)
        let pillRadius = max(4, fontSz * 0.34)

        let content = VStack(alignment: hAlign, spacing: max(1, fontSz * 0.12)) {
            if styleId == "api-spec", let spec = TextEffectRenderSpec.fromJsonString(t.textEffectSpecJson) {
                let outerW = max(1.6, min(4.2, fontSz * CGFloat(max(0.06, Double(spec.strokeWidth) * 0.015))))
                let isDouble = spec.strokeType == "double"
                let fillTop = Color(hex: spec.gradientStartHex ?? spec.fillHex)
                let fillBot = Color(hex: spec.gradientEndHex ?? spec.fillHex)
                let fillGrad = LinearGradient(colors: [fillTop, fillBot], startPoint: .top, endPoint: .bottom)
                let specTracking = CGFloat(max(0, min(6, spec.letterSpacing * 0.25)))
                let specFont = ClypraFont.sans(fontSz, weight: spec.fontWeight >= 800 ? .black : .bold)

                ZStack {
                    if spec.strokeEnabled && isDouble {
                        MultiPassStrokedText(text: headline, font: specFont, fill: .clear, strokeColor: Color(hex: spec.strokeHex), width: outerW * 1.45, tracking: specTracking)
                            .shadow(color: .black.opacity(0.65), radius: 3, x: 1.5, y: 2.5)
                        MultiPassStrokedText(text: headline, font: specFont, fill: .clear, strokeColor: Color(hex: 0x241102), width: outerW * 0.65, tracking: specTracking)
                    } else if spec.strokeEnabled {
                        MultiPassStrokedText(text: headline, font: specFont, fill: .clear, strokeColor: Color(hex: spec.strokeHex), width: outerW, tracking: specTracking)
                    }
                    Text(headline)
                        .font(specFont)
                        .tracking(specTracking)
                        .foregroundStyle(fillGrad)
                        .shadow(
                            color: spec.glowEnabled ? Color(hex: spec.glowHex).opacity(0.9) : (spec.shadowEnabled ? Color(hex: spec.shadowHex).opacity(0.75) : .clear),
                            radius: spec.glowEnabled ? max(6, CGFloat(spec.glowBlur * 0.5)) : CGFloat(spec.shadowBlur * 0.4),
                            x: CGFloat(spec.shadowOffsetX * 0.35),
                            y: CGFloat(spec.shadowOffsetY * 0.35)
                        )
                }
                .padding(.horizontal, spec.panelEnabled ? padH : (spec.strokeEnabled ? outerW + 2 : 2))
                .padding(.vertical, spec.panelEnabled ? padV : (spec.strokeEnabled ? outerW + 1 : 1))
                .background(spec.panelEnabled ? Color(hex: spec.panelHex).opacity(Double(spec.panelOpacity)) : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: pillRadius))
                .transformEffect(CGAffineTransform(a: 1, b: 0, c: CGFloat(spec.skewX * 0.85), d: 1, tx: 0, ty: 0))
                .multilineTextAlignment(mAlign)
                .lineLimit(4)
                .minimumScaleFactor(0.68)
            } else if styleId == "glitch" {
                ZStack {
                    Text(headline)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(Color(hex: 0x22D3EE).opacity(0.85))
                        .offset(x: -1.5, y: -0.4)
                    Text(headline)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(Color(hex: 0xF43F5E).opacity(0.85))
                        .offset(x: 1.5, y: 0.4)
                    Text(headline)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(fgColor)
                }
                .multilineTextAlignment(mAlign)
                .lineLimit(4)
                .minimumScaleFactor(0.72)
            } else if styleId == "outline" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .black, width: strokeW, tracking: tracking)
                    .multilineTextAlignment(mAlign)
                    .lineLimit(4)
                    .minimumScaleFactor(0.72)
            } else if styleId == "outline-light" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .white, width: strokeW, tracking: tracking)
                    .multilineTextAlignment(mAlign)
                    .lineLimit(4)
                    .minimumScaleFactor(0.72)
            } else if styleId == "gold" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: Color(hex: 0xB45309), width: max(0.8, strokeW * 0.8), tracking: tracking)
                    .shadow(color: Color(hex: 0xF59E0B).opacity(0.55), radius: 4, y: 1.5)
                    .multilineTextAlignment(mAlign)
                    .lineLimit(4)
                    .minimumScaleFactor(0.72)
            } else {
                let sColor: Color = {
                    switch styleId {
                    case "neon": return Color(hex: 0x7CC4E8).opacity(0.95)
                    case "retro": return Color(hex: 0xE11D48)
                    case "shadow-hard": return .black
                    case "shadow-soft": return Color.white.opacity(0.72)
                    case "pill-yellow", "pill-dark": return .clear
                    default: return Color.black.opacity(0.45)
                    }
                }()
                let sRadius: CGFloat = styleId == "neon" ? 8 : ((styleId == "retro" || styleId == "shadow-hard") ? 0 : (styleId == "shadow-soft" ? 6 : 2))
                let sX: CGFloat = (styleId == "retro" || styleId == "shadow-hard") ? max(1.5, fontSz * 0.1) : 0
                let sY: CGFloat = (styleId == "retro" || styleId == "shadow-hard") ? max(1.5, fontSz * 0.1) : ((styleId == "neon" || styleId == "shadow-soft") ? 0 : 1.5)
                let glowColor: Color = styleId == "neon" ? Color(hex: 0xA855F7).opacity(0.7) : .clear
                let glowRadius: CGFloat = styleId == "neon" ? 12 : 0
                Text(headline)
                    .font(ClypraFont.sans(fontSz, weight: .bold))
                    .tracking(tracking)
                    .foregroundColor(fgColor)
                    .multilineTextAlignment(mAlign)
                    .lineLimit(4)
                    .minimumScaleFactor(0.72)
                    .fixedSize(horizontal: false, vertical: true)
                    .shadow(color: sColor, radius: sRadius, x: sX, y: sY)
                    .shadow(color: glowColor, radius: glowRadius)
            }
            if !subtitle.isEmpty {
                Text(subtitle)
                    .font(ClypraFont.sans(max(7.5, fontSz * 0.6), weight: .medium))
                    .foregroundColor(.white.opacity(0.8))
                    .multilineTextAlignment(mAlign)
                    .lineLimit(2)
            }
        }

        Group {
            if isTemplateCard {
                HStack(spacing: max(5, fontSz * 0.42)) {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(styleId == "gold" ? Color(hex: 0xFBBF24) : accent)
                        .frame(width: 3, height: subtitle.isEmpty ? max(14, fontSz * 1.1) : max(24, fontSz * 1.9))
                    content
                }
                .padding(.horizontal, padH)
                .padding(.vertical, padV)
                .background(Color.black.opacity(0.72))
                .clipShape(RoundedRectangle(cornerRadius: pillRadius))
                .overlay(RoundedRectangle(cornerRadius: pillRadius).stroke(Color.white.opacity(0.16), lineWidth: 0.75))
            } else if t.textBgEnabled == true || styleId == "pill-dark" || styleId == "pill-yellow" {
                content
                    .padding(.horizontal, padH)
                    .padding(.vertical, padV)
                    .background(styleId == "pill-yellow" ? Color(hex: 0xFACC15) : Color.black.opacity(0.74))
                    .clipShape(RoundedRectangle(cornerRadius: pillRadius))
            } else {
                content
                    .padding(.horizontal, 4)
                    .padding(.vertical, 2)
            }
        }
        .frame(maxWidth: safeW)
        .overlay(
            RoundedRectangle(cornerRadius: pillRadius + 1)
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
