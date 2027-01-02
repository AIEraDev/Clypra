import SwiftUI
import AVFoundation
import CoreImage

struct PreviewCanvasView: View {
    @ObservedObject var store: PrototypeStore
    @ObservedObject private var engineBridge: ClypraEngineBridge
    @ObservedObject private var imageCache = ImageRgbaCache.shared
    @ObservedObject private var proxyManager = ProxyManager.shared
    let project: Project
    @State private var lastRenderKey: String = ""
    @State private var snapGuides: CanvasSnapGuides = CanvasSnapGuides()
    @State private var canvasSize: CGSize = CGSize(width: 240, height: 320)
    @State private var liveTransforms: [String: LiveElementTransform] = [:]

    init(store: PrototypeStore, project: Project) {
        self.store = store
        self._engineBridge = ObservedObject(wrappedValue: store.engineBridge)
        self.project = project
    }

    private static func displayFilterLabel(_ raw: String) -> String {
        switch raw {
        case "builtin:teal-orange": return "Teal & Orange"
        case "builtin:warm-film": return "Warm Film"
        case "builtin:moody-fade": return "Moody Fade"
        case "builtin:noir": return "Noir B&W"
        default:
            if raw.lowercased().hasSuffix(".cube") {
                return URL(fileURLWithPath: raw).deletingPathExtension().lastPathComponent
            }
            return raw
        }
    }

    var body: some View {
        let p = store.palette
        let ratio: CGFloat = project.aspectRatio == "16:9" ? 16.0/9.0 : (project.aspectRatio == "21:9" ? 21.0/9.0 : (project.aspectRatio == "1:1" ? 1.0 : (project.aspectRatio == "4:5" ? 4.0/5.0 : 9.0/16.0)))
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
                    .clipShape(Rectangle())
                    .overlay(Rectangle().stroke(Color.white.opacity(0.08), lineWidth: 0.75))

            if hasRealMedia && store.engineBridge.isEngineReady {
                MetalSurfaceRepresentable(
                    onAttach: { layer, w, h in store.engineBridge.attach(metalLayer: layer, width: w, height: h) },
                    onResize: { w, h in store.engineBridge.resize(width: w, height: h) }
                )
                .clipShape(Rectangle())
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
                    b.filterPreset != "None" ? Self.displayFilterLabel(b.filterPreset) : nil,
                    b.effectKind != "None" ? b.effectKind : nil,
                    (b.bodyEffectKind?.isEmpty == false) ? b.bodyEffectKind : nil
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

            // Top-left playback & missing-media badges
            if let b = base {
                VStack {
                    HStack(spacing: 4) {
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
            } else if store.activeSheet == .filters,
                      let effFilter: (preset: String, intensity: Float) = {
                          if let fc = TimelineRules.activeFilterClip(tracks: project.tracks, clips: project.clips, at: store.playheadSec) {
                              return (fc.filterPreset, fc.effectiveFilterIntensity)
                          }
                          if let b = base, b.filterPreset != "None" {
                              return (b.filterPreset, b.effectiveFilterIntensity)
                          }
                          return nil
                      }() {
                VStack {
                    HStack(spacing: 6) {
                        Text("\(Self.displayFilterLabel(effFilter.preset)) · \(Int((effFilter.intensity * 100).rounded()))%")
                            .font(ClypraFont.sans(10.5, weight: .semibold))
                            .foregroundColor(.white)
                            .lineLimit(1)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .background(Color.black.opacity(0.62))
                            .clipShape(Capsule())
                        Spacer()
                        Text("Hold to compare")
                            .font(ClypraFont.sans(10, weight: .medium))
                            .foregroundColor(.white.opacity(0.85))
                            .lineLimit(1)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Color.black.opacity(0.5))
                            .clipShape(Capsule())
                    }
                    .padding(.horizontal, 8)
                    .padding(.top, 10)
                    Spacer()
                }
                .allowsHitTesting(false)
            }

            // Clipped painted overlay & text layer (matches desktop Program Monitor — zero off-canvas pixel bleed!)
            // Real local video/image overlays render natively in Rust Metal wgpu, so only draw the
            // synthetic PIP placeholder card for dummy clips.
            ForEach(overlays) { ov in
                if ov.mediaAssetId?.hasPrefix("/") != true {
                    let lt = liveTransforms[ov.id]
                    let ox = lt?.offsetX ?? ov.offsetX
                    let oy = lt?.offsetY ?? ov.offsetY
                    let sc = CGFloat(lt?.scale ?? ov.scale)
                    let rot = Double(lt?.rotationDeg ?? ov.rotationDeg)
                    let ovColor = Color(hex: ov.colorSeedHex)
                    let anim = ClipAnimationCatalog.shared.evaluate(clip: ov, playheadSec: store.playheadSec)
                    pipOverlayContent(ov: ov, ovColor: ovColor)
                        .scaleEffect(sc * CGFloat(anim.scaleMul))
                        .rotationEffect(.degrees(rot + anim.rotationDeltaDeg))
                        .opacity(Double(ov.opacity) * max(0, min(1, anim.opacityMul)))
                        .offset(x: CGFloat(ox) * canvasSize.width + CGFloat(anim.translateX), y: CGFloat(oy) * canvasSize.height + CGFloat(anim.translateY))
                        .allowsHitTesting(false)
                }
            }

            // Throttled on-device Body FX preview overlay + one-tap remove pill (Apple Vision)
            if let b = base,
               let bfxName = b.bodyEffectKind, !bfxName.isEmpty,
               let path = b.mediaAssetId, path.hasPrefix("/"),
               let spec = BodyEffectSpec.resolve(nameOrId: bfxName) {
                let srcSec = max(0, store.playheadSec - b.startTimeSec) * max(0.25, min(4.0, Double(b.speed))) + b.trimStartSec
                let qBucket = Int(srcSec * 5.0) // 200 ms buckets for smooth, non-blocking preview
                BodyEffectPreviewOverlayView(
                    clipId: b.id,
                    mediaPath: path,
                    isImage: b.kind == .image,
                    fitFill: b.fitMode == "Fill",
                    spec: spec,
                    timeBucket: qBucket
                )
                .allowsHitTesting(false)

                VStack {
                    HStack {
                        Spacer()
                        Button {
                            let targetId = b.id
                            store.executeCommand("Remove \(bfxName)") { tracks, clips in
                                (tracks, clips.map { c in
                                    var copy = c
                                    if c.id == targetId { copy.bodyEffectKind = nil }
                                    return copy
                                })
                            }
                            store.showToast("Removed \(bfxName)")
                        } label: {
                            Text("✦ \(bfxName)  ×")
                                .font(ClypraFont.sans(10, weight: .semibold))
                                .foregroundColor(Color(hex: 0x7CF7FF))
                                .padding(.horizontal, 8).padding(.vertical, 4)
                                .background(Color(hex: 0x0A1922).opacity(0.82))
                                .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color(hex: 0x00FFFF).opacity(0.6), lineWidth: 0.75))
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                        }
                        .buttonStyle(.plain)
                    }
                    Spacer()
                }
                .padding(8)
            }

            ForEach(texts) { t in
                let lt = liveTransforms[t.id]
                let kf = TimelineRules.evaluateClipTransform(clip: t, localSec: max(0, store.playheadSec - t.startTimeSec))
                let anim = ClipAnimationCatalog.shared.evaluate(clip: t, playheadSec: store.playheadSec)
                let ox = lt?.offsetX ?? kf.offsetX
                let oy = lt?.offsetY ?? kf.offsetY
                let sc = CGFloat(lt?.scale ?? kf.scale) * CGFloat(anim.scaleMul)
                let rot = Double(lt?.rotationDeg ?? kf.rotationDeg) + anim.rotationDeltaDeg
                styledTextOverlay(t, isSelected: false, accent: p.accentPrimary, playheadSec: store.playheadSec, isPlaying: store.isPlaying)
                    .scaleEffect(sc)
                    .rotationEffect(.degrees(rot))
                    .opacity(Double(kf.opacity) * max(0, min(1, anim.opacityMul)))
                    .offset(x: CGFloat(ox) * canvasSize.width + CGFloat(anim.translateX), y: CGFloat(oy) * canvasSize.height + CGFloat(anim.translateY))
                    .allowsHitTesting(false)
            }

            ForEach(captions) { cap in
                let lt = liveTransforms[cap.id]
                let kf = TimelineRules.evaluateClipTransform(clip: cap, localSec: max(0, store.playheadSec - cap.startTimeSec))
                let anim = ClipAnimationCatalog.shared.evaluate(clip: cap, playheadSec: store.playheadSec)
                let ox = lt?.offsetX ?? kf.offsetX
                let oy = lt?.offsetY ?? kf.offsetY
                let sc = CGFloat(lt?.scale ?? kf.scale) * CGFloat(anim.scaleMul)
                let rot = Double(lt?.rotationDeg ?? kf.rotationDeg) + anim.rotationDeltaDeg
                let styleJson = cap.captionStyleJson ?? SubtitleTools.builtInStyles[0].toPresetJson()
                let localSec = max(0.0, store.playheadSec - cap.startTimeSec)
                let activeWordIdx = SubtitleTools.resolveActiveWordIndex(text: cap.textContent, localSec: localSec, durationSec: max(0.4, cap.durationSec), wordTimings: SubtitleTools.decodeWordTimings(cap.captionWordsJson))
                Group {
                    if let kineticJson = cap.textTemplateSpecJson,
                       KineticChoreographyRuntime.isKineticTemplate(rawJson: kineticJson) {
                        KineticChoreographyPreviewView(
                            rawJson: kineticJson,
                            controlsJson: cap.textTemplateControlsJson ?? "{}",
                            text: cap.textContent,
                            localTimeSec: localSec,
                            durationSec: max(0.5, cap.durationSec),
                            canvasSize: canvasSize,
                            accent: p.accentPrimary
                        )
                    } else {
                        StudioCaptionFrameView(
                            text: cap.textContent,
                            styleJson: styleJson,
                            activeWordIdx: activeWordIdx,
                            durationMs: max(400.0, cap.durationSec * 1000.0),
                            maxWidth: canvasSize.width * 0.88,
                            maxHeight: max(44, canvasSize.height * 0.28)
                        )
                    }
                }
                .scaleEffect(sc)
                .rotationEffect(.degrees(rot))
                .opacity(Double(kf.opacity) * max(0, min(1, anim.opacityMul)))
                .offset(x: CGFloat(ox) * canvasSize.width + CGFloat(anim.translateX), y: CGFloat(oy) * canvasSize.height + CGFloat(anim.translateY))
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
        .clipped()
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
            } else if store.selectedClipId != nil {
                store.selectedClipId = nil
                store.haptic(0)
            }
        }
        .onLongPressGesture(minimumDuration: 0.28, maximumDistance: 24, pressing: { pressing in
            let canCompare = base.map { store.activeSheet == .filters || $0.filterPreset != "None" || $0.effectKind != "None" } ?? false
            let next = pressing && canCompare
            if store.isComparingOriginal != next {
                store.isComparingOriginal = next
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
                    onSnapHaptic: { store.haptic(0) },
                    isChromeOnly: true,
                    onLiveTransform: { lt in
                        if let lt { liveTransforms[ov.id] = lt } else { liveTransforms.removeValue(forKey: ov.id) }
                    }
                ) {
                    if ov.mediaAssetId?.hasPrefix("/") == true {
                        let baseSize = resolveRealOverlayBasePt(ov: ov)
                        Color.clear.frame(width: baseSize.width, height: baseSize.height)
                    } else {
                        pipOverlayContent(ov: ov, ovColor: ovColor)
                    }
                }
                .id(ov.id)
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
                    onSnapHaptic: { store.haptic(0) },
                    isChromeOnly: true,
                    onLiveTransform: { lt in
                        if let lt { liveTransforms[t.id] = lt } else { liveTransforms.removeValue(forKey: t.id) }
                    }
                ) {
                    styledTextOverlay(t, isSelected: false, accent: p.accentPrimary, playheadSec: store.playheadSec, isPlaying: store.isPlaying)
                }
                .id(t.id)
            }
            ForEach(captions) { cap in
                let isSel = store.selectedClipId == cap.id
                let styleJson = cap.captionStyleJson ?? SubtitleTools.builtInStyles[0].toPresetJson()
                let localSec = max(0.0, store.playheadSec - cap.startTimeSec)
                let activeWordIdx = SubtitleTools.resolveActiveWordIndex(text: cap.textContent, localSec: localSec, durationSec: max(0.4, cap.durationSec), wordTimings: SubtitleTools.decodeWordTimings(cap.captionWordsJson))
                CanvasTransformGizmo(
                    clip: cap,
                    isSelected: isSel,
                    canvasSize: canvasSize,
                    accent: p.accentPrimary,
                    onSelect: { store.selectedClipId = cap.id; store.haptic(0) },
                    onEdit: { store.selectedClipId = cap.id; store.activeSheet = .captions },
                    onDelete: { store.deleteCaptionCue(clipId: cap.id) },
                    onDuplicate: { store.selectedClipId = cap.id; store.duplicateSelectedClip(toOverlay: false) },
                    onCommitTransform: { nx, ny, ns, nr in
                        store.selectedClipId = cap.id
                        store.updateSelectedTransform(offsetX: nx, offsetY: ny, scale: ns, rotationDeg: nr, label: "Move Caption")
                    },
                    onGuidesChanged: { snapGuides = $0 },
                    onSnapHaptic: { store.haptic(0) },
                    isChromeOnly: true,
                    onLiveTransform: { lt in
                        if let lt { liveTransforms[cap.id] = lt } else { liveTransforms.removeValue(forKey: cap.id) }
                    }
                ) {
                    StudioCaptionFrameView(
                        text: cap.textContent,
                        styleJson: styleJson,
                        activeWordIdx: activeWordIdx,
                        durationMs: max(400.0, cap.durationSec * 1000.0),
                        maxWidth: canvasSize.width * 0.88,
                        maxHeight: max(44, canvasSize.height * 0.28)
                    )
                }
                .id(cap.id)
            }
            // Topmost guide-line layer: sits above all overlays, texts, captions, and selection handles.
            CanvasSnapGuideOverlay(guides: snapGuides, accent: p.accentPrimary)
                .frame(width: canvasSize.width, height: canvasSize.height)
                .zIndex(200)
                .allowsHitTesting(false)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
        .onAppear {
            lastRenderKey = ""
            ProxyManager.shared.ensureProxies(for: project, proxyEnabled: store.proxyEditingEnabled)
            imageCache.ensureCached(for: project)
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: store.proxyEditingEnabled) { _, enabled in
            ProxyManager.shared.ensureProxies(for: project, proxyEnabled: enabled)
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: store.previewQuality) { _, _ in
            lastRenderKey = ""
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: engineBridge.isSurfaceReady) { _, ready in
            if ready {
                lastRenderKey = ""
                renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
            } else {
                lastRenderKey = ""
            }
        }
        .onChange(of: engineBridge.attachRevision) { _, _ in
            lastRenderKey = ""
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: proxyManager.revision) { _, _ in
            lastRenderKey = ""
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: imageCache.revision) { _, _ in
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: project.clips) { _, _ in
            imageCache.ensureCached(for: project)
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
        .onChange(of: liveTransforms) { _, _ in
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
    }

    /// Unscaled (`userScale = 1`) conform bounding box in pt so gizmo handles match the Rust GPU layer.
    private func resolveRealOverlayBasePt(ov: Clip) -> CGSize {
        let cw = max(24, Float(canvasSize.width))
        let ch = max(24, Float(canvasSize.height))
        if ov.kind == .image, let rawPath = ov.mediaAssetId, ImageRgbaCache.isSupportedImagePath(rawPath),
           let cached = ImageRgbaCache.getCached(rawPath) {
            let rect = ImageRgbaCache.resolveConformRect(
                fitMode: ov.fitMode,
                srcWidth: Float(cached.width),
                srcHeight: Float(cached.height),
                canvasWidth: cw,
                canvasHeight: ch,
                userScale: 1.0,
                offsetXNorm: 0.0,
                offsetYNorm: 0.0
            )
            return CGSize(width: CGFloat(max(24, rect.w)), height: CGFloat(max(24, rect.h)))
        }
        return CGSize(width: CGFloat(cw), height: CGFloat(ch))
    }

    @ViewBuilder
    private func pipOverlayContent(ov: Clip, ovColor: Color) -> some View {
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

    @ViewBuilder
    private func styledTextOverlay(_ t: Clip, isSelected: Bool, accent: Color, playheadSec: Double = 0, isPlaying: Bool = false) -> some View {
        let styleId = (t.textEffectStyle ?? "none").lowercased()
        let fgColor: Color = {
            if styleId == "gold" { return Color(hex: 0xFCD34D) }
            if styleId == "pill-yellow" { return Color(hex: 0x0B0E12) }
            return Color(hex: t.textColorHex ?? 0xFFFFFF)
        }()
        // Flagship NLE proportional typography: scale purely relative to real canvas width
        // with NO clamps or auto-shrink so preview matches exported MP4 1:1.
        let cW = max(120, canvasSize.width)
        let safeW = cW * 0.86
        let sizeNorm = CGFloat(max(0, min(1, ((t.textFontSize ?? 22) - 14) / 26.0)))
        let fontSz = max(4.0, cW * (0.052 + sizeNorm * 0.036))
        let strokeW = max(0.8, fontSz * 0.095)
        let customStrokeW = CGFloat(max(0, t.textStrokeWidth ?? 0)) * (cW / 360.0)
        let customStrokeColor = Color(hex: t.textStrokeColorHex ?? 0x000000)
        let tracking: CGFloat = (styleId == "cinema" ? fontSz * 0.14 : 0) + CGFloat(t.textLetterSpacing ?? 0) * (cW / 360.0)
        let hAlign: HorizontalAlignment = t.textAlign == "left" ? .leading : (t.textAlign == "right" ? .trailing : .center)
        let mAlign: TextAlignment = t.textAlign == "left" ? .leading : (t.textAlign == "right" ? .trailing : .center)
        let rawHeadline = t.textContent.isEmpty ? "Title" : t.textContent
        let headline = styleId == "cinema" ? rawHeadline.uppercased() : rawHeadline
        let subtitle = t.textSubtitle ?? ""
        let isTemplateCard = !(t.textTemplateId ?? "").isEmpty
        let padH = fontSz * 0.52
        let padV = fontSz * 0.26
        let pillRadius = CGFloat(max(0, min(24, t.textBgRadius ?? Float(max(4, fontSz * 0.34))))) * (cW / 360.0)
        let bgOpacity = Double(max(0, min(1, t.textBgOpacity ?? 0.74)))

        if let tplRaw = t.textTemplateSpecJson, !tplRaw.isEmpty {
            let localTime = max(0.0, min(t.durationSec, playheadSec - t.startTimeSec))
            let ctrlJson = t.textTemplateControlsJson ?? "{}"
            switch TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: tplRaw) {
            case .unsupportedPlaceholder(_, let message):
                Text(message)
                    .font(ClypraFont.sans(max(10, min(14, fontSz * 0.55)), weight: .semibold))
                    .foregroundColor(Color(hex: 0xFDE68A))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .frame(maxWidth: cW * 0.72)
                    .background(Color(hex: 0x17171F).opacity(0.90))
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(isSelected ? accent : Color(hex: 0xF59E0B), lineWidth: 1.5)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 8))
            case .renderTemplate:
                if KineticChoreographyRuntime.isKineticTemplate(rawJson: tplRaw) {
                    KineticChoreographyPreviewView(
                        rawJson: tplRaw,
                        controlsJson: ctrlJson,
                        text: t.textContent,
                        localTimeSec: localTime,
                        durationSec: max(0.5, t.durationSec),
                        canvasSize: canvasSize,
                        accent: accent
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 6)
                            .stroke(isSelected ? accent : .clear, lineWidth: 1.5)
                    )
                } else {
                    StudioTextTemplateFrameView(
                        rawJson: tplRaw,
                        controlsJson: ctrlJson,
                        localTimeSec: localTime,
                        durationSec: max(0.5, t.durationSec),
                        isPlaying: isPlaying,
                        maxWidth: cW * 0.94,
                        maxHeight: max(72, canvasSize.height * 0.62),
                        fallbackTitle: headline,
                        fallbackSubtitle: subtitle,
                        accent: accent
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 6)
                            .stroke(isSelected ? accent : .clear, lineWidth: 1.5)
                    )
                }
            }
        } else {
            let content = VStack(alignment: hAlign, spacing: max(1, fontSz * 0.12)) {
            if styleId == "api-spec", let spec = TextEffectRenderSpec.fromJsonString(t.textEffectSpecJson), let rawJson = spec.rawJson {
                StudioTextEffectImageView(
                    rawJson: rawJson,
                    text: headline,
                    maxWidth: safeW,
                    maxHeight: max(60, canvasSize.height * 0.46),
                    fallbackColor: Color(hex: spec.gradientStartHex ?? spec.fillHex),
                    fallbackFont: ClypraFont.sans(fontSz, weight: .black)
                )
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
            } else if styleId == "outline" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .black, width: strokeW, tracking: tracking)
                    .multilineTextAlignment(mAlign)
                    .lineLimit(4)
            } else if styleId == "outline-light" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .white, width: strokeW, tracking: tracking)
                    .multilineTextAlignment(mAlign)
                    .lineLimit(4)
            } else if styleId == "gold" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: Color(hex: 0xB45309), width: max(0.8, strokeW * 0.8), tracking: tracking)
                    .shadow(color: Color(hex: 0xF59E0B).opacity(0.55), radius: 4, y: 1.5)
                    .multilineTextAlignment(mAlign)
                    .lineLimit(4)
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
                if customStrokeW > 0.25 && styleId != "pill-yellow" {
                    MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .bold), fill: fgColor, strokeColor: customStrokeColor, width: customStrokeW, tracking: tracking)
                        .multilineTextAlignment(mAlign)
                        .lineLimit(4)
                        .fixedSize(horizontal: false, vertical: true)
                        .shadow(color: sColor, radius: sRadius, x: sX, y: sY)
                        .shadow(color: glowColor, radius: glowRadius)
                } else {
                    Text(headline)
                        .font(ClypraFont.sans(fontSz, weight: .bold))
                        .tracking(tracking)
                        .foregroundColor(fgColor)
                        .multilineTextAlignment(mAlign)
                        .lineLimit(4)
                        .fixedSize(horizontal: false, vertical: true)
                        .shadow(color: sColor, radius: sRadius, x: sX, y: sY)
                        .shadow(color: glowColor, radius: glowRadius)
                }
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
                let vAlign: Alignment = {
                    switch (t.textValign ?? "center").lowercased() {
                    case "top": return .top
                    case "bottom": return .bottom
                    default: return .center
                    }
                }()
                let minBoxH: CGFloat = (t.textValign ?? "center").lowercased() != "center" ? fontSz * 2.8 : 0
                content
                    .padding(.horizontal, padH)
                    .padding(.vertical, padV)
                    .frame(minHeight: minBoxH, alignment: vAlign)
                    .background(styleId == "pill-yellow" ? Color(hex: 0xFACC15).opacity(bgOpacity) : Color.black.opacity(bgOpacity))
                    .clipShape(RoundedRectangle(cornerRadius: pillRadius))
            } else {
                let vOffset: CGFloat = {
                    switch (t.textValign ?? "center").lowercased() {
                    case "top": return -fontSz * 0.28
                    case "bottom": return fontSz * 0.28
                    default: return 0
                    }
                }()
                content
                    .padding(.horizontal, 4)
                    .padding(.vertical, 2)
                    .offset(y: vOffset)
            }
        }
        .frame(maxWidth: safeW)
        .overlay(
            RoundedRectangle(cornerRadius: pillRadius + 1)
                .stroke(isSelected ? accent : .clear, lineWidth: 1.5)
        )
        }
    }

    private func renderCurrentFrame(at timeSec: Double, hasRealMedia: Bool) {
        guard hasRealMedia, engineBridge.isSurfaceReady else { return }
        guard SceneJsonBuilder.hasRenderableVisual(project: project, timeSec: timeSec) else { return }
        let frameIdx = max(0, Int(timeSec * Double(project.fps)))
        let layerZMap = TimelineRules.layerZIndexMap(tracks: project.tracks)
        let hiddenTracks = Set(project.tracks.filter { $0.isHidden }.map { $0.id })
        let hiddenSig = hiddenTracks.sorted().joined(separator: ",")
        let activeSig = project.clips
            .filter { c in
                !hiddenTracks.contains(c.trackId) &&
                (c.kind == .video || c.kind == .image) &&
                timeSec >= c.startTimeSec &&
                (timeSec < c.startTimeSec + c.durationSec ||
                    (project.totalDurationSec > 0 && abs(timeSec - project.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
            }
            .map { c in
                let lt = liveTransforms[c.id]
                let kf = TimelineRules.evaluateClipTransform(clip: c, localSec: max(0, timeSec - c.startTimeSec))
                let effS = lt?.scale ?? kf.scale
                let effX = lt?.offsetX ?? kf.offsetX
                let effY = lt?.offsetY ?? kf.offsetY
                let effR = lt?.rotationDeg ?? kf.rotationDeg
                return "\(c.id):\(c.trackId):\(c.mediaAssetId ?? ""):\(String(format: "%.3f,%.2f", c.trimStartSec, c.speed)):\(layerZMap[c.trackId] ?? 0):\(c.fitMode):\(String(format: "%.3f,%.3f,%.3f,%.1f,%.2f", effS, effX, effY, effR, kf.opacity)):\(c.flipX ? 1 : 0)\(c.flipY ? 1 : 0):\(c.blendMode):\(c.filterPreset):\(String(format: "%.2f", c.effectiveFilterIntensity)):\(c.effectKind):\(String(format: "%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f", c.exposure, c.contrast, c.saturation, c.temperature ?? 0, c.tint ?? 0, c.brightness ?? 0, c.vignette ?? 0, c.grainIntensity ?? 0))"
            }
            .joined(separator: ",")
        let activeFilterClip = TimelineRules.activeFilterClip(tracks: project.tracks, clips: project.clips, at: timeSec)
        let filterSig = activeFilterClip.map { "\($0.id):\($0.filterPreset):\(String(format: "%.2f", $0.effectiveFilterIntensity))" } ?? "none"
        let key = "\(project.id)|\(project.aspectRatio)|\(frameIdx)|\(store.previewQuality)|\(store.catalogRevision)|\(store.isComparingOriginal)|\(store.proxyEditingEnabled)|\(ProxyManager.shared.revision)|\(imageCache.revision)|\(filterSig)|\(hiddenSig)|\(activeSig)"
        guard key != lastRenderKey else { return }
        lastRenderKey = key
        let json = SceneJsonBuilder.buildFrameRequestJson(
            project: project,
            timeSec: timeSec,
            generation: store.engineBridge.nextGeneration(),
            catalogRepo: store.catalogRepo,
            bypassGrades: store.isComparingOriginal,
            useProxy: store.proxyEditingEnabled,
            previewQuality: store.previewQuality,
            liveTransforms: liveTransforms
        )
        store.engineBridge.renderSceneAsync(sceneJson: json)
    }
}

/// Renders an exact desktop `@clypra-studio/engine` rasterized PNG via `StudioTextEffectRenderer`.
private struct StudioTextEffectImageView: View {
    let rawJson: String
    let text: String
    let maxWidth: CGFloat
    let maxHeight: CGFloat
    let fallbackColor: Color
    let fallbackFont: Font
    @State private var image: UIImage? = nil

    var body: some View {
        let display = image ?? StudioTextEffectRenderer.shared.cached(rawJson: rawJson, text: text)
        Group {
            if let img = display {
                let aspect = max(0.2, img.size.width / max(1, img.size.height))
                let w = min(maxWidth, maxHeight * aspect)
                let h = w / aspect
                Image(uiImage: img)
                    .resizable()
                    .interpolation(.high)
                    .frame(width: w, height: h)
            } else {
                Text(text)
                    .font(fallbackFont)
                    .foregroundColor(fallbackColor.opacity(0.85))
                    .padding(6)
            }
        }
        .task(id: "\(text)||\(rawJson.hashValue)") {
            if let hit = StudioTextEffectRenderer.shared.cached(rawJson: rawJson, text: text) {
                self.image = hit
                return
            }
            StudioTextEffectRenderer.shared.render(rawJson: rawJson, text: text) { rendered in
                self.image = rendered
            }
        }
    }
}

/// Renders an animated `@clypra-studio/engine` text template frame at clip-local `localTimeSec`.
/// Holds the last rendered frame while the next frame renders for zero-flicker playback & scrubbing.
struct StudioTextTemplateFrameView: View {
    let rawJson: String
    let controlsJson: String
    let localTimeSec: Double
    let durationSec: Double
    let isPlaying: Bool
    let maxWidth: CGFloat
    let maxHeight: CGFloat
    var fallbackTitle: String = "Template"
    var fallbackSubtitle: String = ""
    var accent: Color = Color(hex: 0x7CC4E8)

    @State private var lastImage: UIImage? = nil
    @State private var lastIdentity: String = ""

    var body: some View {
        let identity = "\(rawJson.hashValue)||\(controlsJson.hashValue)"
        let qTime = StudioTextEffectRenderer.quantizeTemplateTime(localTimeSec, durationSec: durationSec)
        let exactHit = StudioTextEffectRenderer.shared.cachedTemplateFrame(
            rawJson: rawJson,
            controlsJson: controlsJson,
            timeSec: qTime,
            durationSec: durationSec
        )
        let heroFallback: UIImage? = {
            guard lastImage == nil || lastIdentity != identity else { return nil }
            let meta = TextTemplateMeta.parse(rawJson: rawJson)
            let heroT = meta?.heroTimeSec ?? min(1.2, max(0.35, durationSec * 0.45))
            return StudioTextEffectRenderer.shared.cachedTemplateFrame(
                rawJson: rawJson,
                controlsJson: controlsJson,
                timeSec: heroT,
                durationSec: durationSec
            )
        }()
        let display = exactHit ?? (lastIdentity == identity ? lastImage : nil) ?? heroFallback

        Group {
            if let img = display {
                let aspect = max(0.25, img.size.width / max(1, img.size.height))
                let w = min(maxWidth, maxHeight * aspect)
                let h = w / aspect
                Image(uiImage: img)
                    .resizable()
                    .interpolation(.high)
                    .frame(width: w, height: h)
            } else {
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 2).fill(accent).frame(width: 3, height: fallbackSubtitle.isEmpty ? 16 : 26)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(fallbackTitle).font(ClypraFont.sans(12, weight: .bold)).foregroundColor(.white).lineLimit(1)
                        if !fallbackSubtitle.isEmpty {
                            Text(fallbackSubtitle).font(ClypraFont.sans(9, weight: .medium)).foregroundColor(.white.opacity(0.75)).lineLimit(1)
                        }
                    }
                }
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(Color.black.opacity(0.66))
                .clipShape(RoundedRectangle(cornerRadius: 7))
            }
        }
        .task(id: "\(identity)||\(Int((qTime * 20).rounded()))||\(isPlaying ? 1 : 0)") {
            let meta = TextTemplateMeta.parse(rawJson: rawJson)
            let heroT = meta?.heroTimeSec ?? min(1.2, max(0.35, durationSec * 0.45))
            // Always warm & persist hero frame once so project poster thumbnails never show blank t=0.
            if StudioTextEffectRenderer.shared.cachedTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: heroT, durationSec: durationSec) == nil {
                StudioTextEffectRenderer.shared.renderTemplateFrame(
                    rawJson: rawJson,
                    controlsJson: controlsJson,
                    timeSec: heroT,
                    durationSec: durationSec,
                    persistToDisk: true
                ) { heroImg in
                    if let heroImg, lastImage == nil {
                        self.lastIdentity = identity
                        self.lastImage = heroImg
                    }
                }
            }

            if let hit = StudioTextEffectRenderer.shared.cachedTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: qTime, durationSec: durationSec) {
                self.lastIdentity = identity
                self.lastImage = hit
            } else {
                StudioTextEffectRenderer.shared.renderTemplateFrame(
                    rawJson: rawJson,
                    controlsJson: controlsJson,
                    timeSec: qTime,
                    durationSec: durationSec,
                    persistToDisk: abs(qTime - heroT) < 0.06
                ) { rendered in
                    guard let rendered else { return }
                    self.lastIdentity = identity
                    self.lastImage = rendered
                }
            }

            if isPlaying {
                StudioTextEffectRenderer.shared.prefetchTemplateFrames(
                    rawJson: rawJson,
                    controlsJson: controlsJson,
                    fromTime: qTime,
                    durationSec: durationSec,
                    stepSec: 0.05,
                    count: 5
                )
            }
        }
    }
}

/// Renders a v4 kinetic choreography template in live editor preview using the
/// exact same retained-beat `KineticChoreographyRuntime` path as export, plus an
/// explicit badge for features capability-gated on mobile (e.g. behind-subject).
private struct KineticChoreographyPreviewView: View {
    let rawJson: String
    let controlsJson: String
    let text: String
    let localTimeSec: Double
    let durationSec: Double
    let canvasSize: CGSize
    let accent: Color

    @State private var plan: KineticChoreographyRuntime.BatchPlanEnvelope? = nil
    @State private var beatImages: [String: UIImage] = [:]
    @State private var loadedIdentity: String = ""

    private var gatedNotices: [String] {
        KineticChoreographyRuntime.detectGatedNotices(rawJson: rawJson, controlsJson: controlsJson)
    }

    var body: some View {
        let w = max(64, Int(canvasSize.width.rounded()))
        let h = max(64, Int(canvasSize.height.rounded()))
        let identity = "\(rawJson.hashValue)||\(controlsJson.hashValue)||\(text)||\(Int((durationSec * 10).rounded()))||\(w)x\(h)"

        ZStack(alignment: .top) {
            if let env = plan, !beatImages.isEmpty {
                let beatStates = KineticChoreographyRuntime.states(in: env, localTimeSec: localTimeSec)
                ZStack {
                    ForEach(Array(beatStates.enumerated()), id: \.offset) { _, st in
                        if st.opacity > 0.001, let img = beatImages[st.rasterKey] {
                            let sigma = KineticChoreographyRuntime.sigmaPx(
                                blurFractionOfOutputWidth: st.blurFractionOfOutputWidth,
                                outputWidthPx: Double(canvasSize.width)
                            )
                            let posX = canvasSize.width * CGFloat(st.transform.translateX)
                            let posY = canvasSize.height * CGFloat(st.transform.translateY)
                            Image(uiImage: img)
                                .resizable()
                                .interpolation(.high)
                                .frame(width: img.size.width, height: img.size.height)
                                .blur(radius: CGFloat(sigma))
                                .scaleEffect(x: CGFloat(st.transform.scaleX), y: CGFloat(st.transform.scaleY))
                                .rotationEffect(.degrees(st.transform.rotateDeg))
                                .opacity(max(0.0, min(1.0, st.opacity)))
                                .position(x: posX, y: posY)
                        }
                    }
                }
                .frame(width: canvasSize.width, height: canvasSize.height)
            } else {
                Text(text.isEmpty ? "Kinetic Template" : text)
                    .font(ClypraFont.sans(12, weight: .bold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(Color.black.opacity(0.66))
                    .clipShape(RoundedRectangle(cornerRadius: 7))
            }

            if !gatedNotices.isEmpty {
                Text(gatedNotices.joined(separator: " • "))
                    .font(ClypraFont.sans(9, weight: .semibold))
                    .foregroundColor(Color(hex: 0xFDE68A))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Color(hex: 0x17171F).opacity(0.88))
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color(hex: 0xF59E0B), lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .padding(.top, 6)
            }
        }
        .frame(width: canvasSize.width, height: canvasSize.height)
        .task(id: identity) {
            if loadedIdentity == identity && plan != nil { return }
            guard let reqJson = KineticChoreographyRuntime.buildBatchRequestJson(
                templateRawJson: rawJson,
                controlsJson: controlsJson,
                text: text,
                durationSec: durationSec,
                canvasWidth: w,
                canvasHeight: h,
                fps: 30.0
            ) else { return }
            StudioTextEffectRenderer.shared.solveKineticBatch(requestJson: reqJson) { env in
                guard let env else { return }
                self.loadedIdentity = identity
                self.plan = env
                for beat in KineticChoreographyRuntime.uniqueBeats(in: env) {
                    StudioTextEffectRenderer.shared.renderKineticBeat(
                        beatJson: beat.rawJson,
                        rasterKey: beat.rasterKey,
                        outputWidthPx: w,
                        outputHeightPx: h
                    ) { img in
                        if let img {
                            self.beatImages[beat.rasterKey] = img
                        }
                    }
                }
            }
        }
    }
}

/// Renders a word-timed animated `@clypra-studio/engine/captions` frame on the editor canvas.
private struct StudioCaptionFrameView: View {
    let text: String
    let styleJson: String
    let activeWordIdx: Int
    let durationMs: Double
    let maxWidth: CGFloat
    let maxHeight: CGFloat

    @State private var lastImg: UIImage? = nil
    @State private var lastIdentity: String = ""

    var body: some View {
        let identity = "\(text.hashValue)||\(styleJson.hashValue)"
        let exact = StudioTextEffectRenderer.shared.cachedCaptionFrame(text: text, styleJson: styleJson, activeWordIdx: activeWordIdx)
        let display = exact ?? (lastIdentity == identity ? lastImg : nil)

        Group {
            if let img = display {
                let aspect = max(0.3, img.size.width / max(1, img.size.height))
                let w = min(maxWidth, maxHeight * aspect)
                let h = w / aspect
                Image(uiImage: img)
                    .resizable()
                    .interpolation(.high)
                    .frame(width: w, height: h)
            } else {
                // Never flash a hardcoded yellow placeholder while the styled caption bitmap renders.
                Color.clear.frame(width: 0, height: 0)
            }
        }
        .task(id: "\(identity)||\(activeWordIdx)") {
            if let hit = StudioTextEffectRenderer.shared.cachedCaptionFrame(text: text, styleJson: styleJson, activeWordIdx: activeWordIdx) {
                self.lastIdentity = identity
                self.lastImg = hit
            } else {
                StudioTextEffectRenderer.shared.renderCaptionFrame(
                    text: text,
                    styleJson: styleJson,
                    activeWordIdx: activeWordIdx,
                    durationMs: durationMs,
                    persistToDisk: activeWordIdx == 0
                ) { rendered in
                    guard let rendered else { return }
                    self.lastIdentity = identity
                    self.lastImg = rendered
                }
            }
            // Pre-warm remaining word-highlight states for this cue so subsequent words hit
            // memory cache synchronously (0 ms) instead of lagging behind speech on WKWebView.
            let wordCount = text.split(whereSeparator: { $0.isWhitespace }).count
            if wordCount > 1 {
                let cap = min(wordCount, 12)
                for idx in 0..<cap where idx != activeWordIdx {
                    if StudioTextEffectRenderer.shared.cachedCaptionFrame(text: text, styleJson: styleJson, activeWordIdx: idx) == nil {
                        StudioTextEffectRenderer.shared.renderCaptionFrame(
                            text: text,
                            styleJson: styleJson,
                            activeWordIdx: idx,
                            durationMs: durationMs,
                            persistToDisk: false
                        ) { _ in }
                    }
                }
            }
        }
    }
}

private struct BodyEffectPreviewOverlayView: View {
    let clipId: String
    let mediaPath: String
    let isImage: Bool
    let fitFill: Bool
    let spec: BodyEffectSpec
    let timeBucket: Int

    @State private var renderedImage: UIImage? = nil
    nonisolated private static let ciContext = CIContext()

    var body: some View {
        let taskKey = "\(clipId):\(mediaPath):\(spec.kind.rawValue):\(timeBucket)"
        Group {
            if let img = renderedImage {
                ZStack {
                    if spec.kind == .cutout { Color.black }
                    Image(uiImage: img)
                        .resizable()
                        .aspectRatio(contentMode: fitFill ? .fill : .fit)
                }
            }
        }
        .task(id: taskKey) {
            let path = mediaPath
            let isImg = isImage
            let s = spec
            let tSec = Double(timeBucket) * 0.2
            let outImg = await Task.detached(priority: .userInitiated) { () -> UIImage? in
                let sourceCI: CIImage?
                if isImg {
                    if let ui = UIImage(contentsOfFile: path), let ci = CIImage(image: ui) {
                        sourceCI = ci
                    } else {
                        sourceCI = nil
                    }
                } else {
                    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
                    let gen = AVAssetImageGenerator(asset: asset)
                    gen.appliesPreferredTrackTransform = true
                    gen.maximumSize = CGSize(width: 320, height: 568)
                    let cm = CMTime(seconds: max(0, tSec), preferredTimescale: 600)
                    if let cg = try? gen.copyCGImage(at: cm, actualTime: nil) {
                        sourceCI = CIImage(cgImage: cg)
                    } else {
                        sourceCI = nil
                    }
                }
                guard let ci = sourceCI else { return nil }
                let fx = BodyEffectRenderer.shared.apply(to: ci, spec: s, timeSec: tSec, fast: true)
                guard let cgOut = Self.ciContext.createCGImage(fx, from: fx.extent) else { return nil }
                return UIImage(cgImage: cgOut)
            }.value
            if !Task.isCancelled, let outImg {
                renderedImage = outImg
            }
        }
    }
}
