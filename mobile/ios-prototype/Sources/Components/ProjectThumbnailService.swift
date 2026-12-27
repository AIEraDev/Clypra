import SwiftUI
import UIKit

/// Canonical project poster thumbnail service mirroring desktop `ProjectThumbnailService.ts`.
/// Renders the composited preview look (video/image frames, overlays, `@clypra-studio/engine`
/// text effect PNGs, template cards, and styled text/captions) to an atomic JPEG at
/// `Documents/project_thumbs/<projectId>.jpg` so Home & Projects cards sync immediately on close/save.
final class ProjectThumbnailService: @unchecked Sendable {
    static let shared = ProjectThumbnailService()

    private let memoryCache = NSCache<NSString, UIImage>()
    private let renderQueue = DispatchQueue(label: "com.clypra.project-thumb", qos: .userInitiated)
    private let lock = NSLock()
    private var inFlight: Set<String> = []

    private let dirUrl: URL = {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dir = docs.appendingPathComponent("project_thumbs", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    private init() {
        memoryCache.countLimit = 80
    }

    func fileUrl(for projectId: String) -> URL {
        let safe = projectId.replacingOccurrences(of: "/", with: "_")
        return dirUrl.appendingPathComponent("\(safe).v2.jpg")
    }

    func cached(projectId: String) -> UIImage? {
        let key = projectId as NSString
        if let hit = memoryCache.object(forKey: key) { return hit }
        let url = fileUrl(for: projectId)
        if let data = try? Data(contentsOf: url), let img = UIImage(data: data) {
            memoryCache.setObject(img, forKey: key)
            return img
        }
        return nil
    }

    func hasSavedThumbnail(projectId: String) -> Bool {
        FileManager.default.fileExists(atPath: fileUrl(for: projectId).path)
    }

    func deleteThumbnail(projectId: String) {
        memoryCache.removeObject(forKey: projectId as NSString)
        try? FileManager.default.removeItem(at: fileUrl(for: projectId))
    }

    func clearMemoryCache() {
        memoryCache.removeAllObjects()
    }

    /// Mirrors desktop `resolvePosterTimestamp`: prefers `0.0s` when any visual clip is active there,
    /// otherwise jumps to the start time of the earliest visual clip.
    func resolvePosterTimestamp(clips: [Clip]) -> Double {
        let visuals = clips.filter { $0.kind == .video || $0.kind == .image || $0.kind == .text || $0.kind == .caption }
        guard !visuals.isEmpty else { return 0.0 }
        if visuals.contains(where: { $0.startTimeSec <= 0.001 && $0.startTimeSec + $0.durationSec > 0.001 }) {
            return 0.0
        }
        return max(0.0, visuals.map(\.startTimeSec).min() ?? 0.0)
    }

    private func activeClips(in project: Project, at timeSec: Double) -> [Clip] {
        let hiddenTrackIds = Set(project.tracks.filter { $0.hidden == true }.map(\.id))
        let order = Dictionary(uniqueKeysWithValues: project.tracks.map { ($0.id, $0.index) })
        return project.clips.filter { c in
            !hiddenTrackIds.contains(c.trackId) &&
            timeSec >= c.startTimeSec - 0.001 &&
            timeSec < c.startTimeSec + c.durationSec
        }.sorted { (order[$0.trackId] ?? 0) < (order[$1.trackId] ?? 0) }
    }

    /// Generates and persists a composited poster thumbnail for `project`.
    /// When `preferredTimeSec` is provided and shows visual content, captures that exact look
    /// so closing the editor matches the user's live preview immediately.
    @MainActor
    func captureAndSave(
        project: Project,
        preferredTimeSec: Double? = nil,
        force: Bool = false,
        onComplete: ((UIImage?) -> Void)? = nil
    ) {
        let pid = project.id
        if !force && hasSavedThumbnail(projectId: pid) {
            onComplete?(cached(projectId: pid))
            return
        }
        lock.lock()
        if !force && inFlight.contains(pid) {
            lock.unlock()
            return
        }
        inFlight.insert(pid)
        lock.unlock()

        let activePreferred = preferredTimeSec.flatMap { t -> Double? in
            let list = activeClips(in: project, at: t)
            let hasVisual = list.contains { $0.kind == .video || $0.kind == .image || $0.kind == .text || $0.kind == .caption }
            return hasVisual ? max(0.0, t) : nil
        }
        let targetSec = activePreferred ?? resolvePosterTimestamp(clips: project.clips)
        let active = activeClips(in: project, at: targetSec)

        // Grab already-cached @clypra-studio/engine text effect PNGs & animated template hero frames (instant)
        var fxImages: [String: UIImage] = [:]
        for c in active where c.kind == .text {
            if let tplRaw = c.textTemplateSpecJson, !tplRaw.isEmpty {
                let meta = TextTemplateMeta.parse(rawJson: tplRaw)
                let heroT = meta?.heroTimeSec ?? min(1.2, max(0.35, c.durationSec * 0.45))
                let ctrlJson = c.textTemplateControlsJson ?? "{}"
                if let hit = StudioTextEffectRenderer.shared.cachedTemplateFrame(rawJson: tplRaw, controlsJson: ctrlJson, timeSec: heroT, durationSec: max(0.5, c.durationSec)) {
                    fxImages[c.id] = hit
                    continue
                }
            }
            if let spec = TextEffectRenderSpec.fromJsonString(c.textEffectSpecJson),
               let raw = spec.rawJson, !raw.isEmpty {
                let txt = c.textContent.isEmpty ? (spec.sampleText.isEmpty ? "CLYPRA" : spec.sampleText) : c.textContent
                if let hit = StudioTextEffectRenderer.shared.cached(rawJson: raw, text: txt) {
                    fxImages[c.id] = hit
                }
            }
        }
        for c in active where c.kind == .caption {
            let styleJson = c.captionStyleJson ?? SubtitleTools.builtInStyles[0].toPresetJson()
            if let hit = StudioTextEffectRenderer.shared.cachedCaptionFrame(text: c.textContent, styleJson: styleJson, activeWordIdx: 0) {
                fxImages[c.id] = hit
            }
        }

        renderQueue.async { [weak self] in
            guard let self else { return }
            let rendered = self.renderPoster(project: project, active: active, targetSec: targetSec, fxImages: fxImages)
            if let rendered, let data = rendered.jpegData(compressionQuality: 0.84) {
                let dest = self.fileUrl(for: pid)
                let tmp = dest.appendingPathExtension("tmp")
                do {
                    try data.write(to: tmp, options: .atomic)
                    if FileManager.default.fileExists(atPath: dest.path) {
                        try? FileManager.default.removeItem(at: dest)
                    }
                    try FileManager.default.moveItem(at: tmp, to: dest)
                } catch {
                    try? FileManager.default.removeItem(at: tmp)
                }
                self.memoryCache.setObject(rendered, forKey: pid as NSString)
            }
            self.lock.lock()
            self.inFlight.remove(pid)
            self.lock.unlock()
            DispatchQueue.main.async {
                onComplete?(rendered)
            }
        }
    }

    private func renderPoster(
        project: Project,
        active: [Clip],
        targetSec: Double,
        fxImages: [String: UIImage]
    ) -> UIImage? {
        guard !active.isEmpty else { return nil }

        let (w, h): (CGFloat, CGFloat) = {
            switch project.aspectRatio {
            case "16:9": return (640, 360)
            case "21:9": return (640, 274)
            case "1:1": return (480, 480)
            default: return (360, 640) // 9:16 exact portrait aspect
            }
        }()
        let size = CGSize(width: w, height: h)

        let fmt = UIGraphicsImageRendererFormat()
        fmt.opaque = true
        fmt.scale = 1.0

        return UIGraphicsImageRenderer(size: size, format: fmt).image { ctx in
            let cg = ctx.cgContext
            // Studio dark canvas background
            UIColor(red: 10/255, green: 13/255, blue: 18/255, alpha: 1).setFill()
            cg.fill(CGRect(origin: .zero, size: size))

            let baseClip = active.first { $0.kind == .video || $0.kind == .image }
            if let b = baseClip {
                if let img = decodeMediaFrame(clip: b, at: targetSec, maxHeight: UInt32(h)) {
                    drawAspectFill(img, in: CGRect(origin: .zero, size: size))
                } else {
                    let c = uiColor(b.colorSeedHex)
                    let grad = CGGradient(
                        colorsSpace: CGColorSpaceCreateDeviceRGB(),
                        colors: [blend(c, .white, 0.12).cgColor, blend(c, .black, 0.48).cgColor] as CFArray,
                        locations: [0, 1]
                    )
                    if let grad {
                        cg.drawLinearGradient(grad, start: .zero, end: CGPoint(x: w, y: h), options: [])
                    }
                }
            }

            // Overlay images/videos
            for ov in active where (ov.kind == .video || ov.kind == .image) && ov.id != baseClip?.id {
                guard let img = decodeMediaFrame(clip: ov, at: targetSec, maxHeight: 240) else { continue }
                let ovScale = CGFloat(max(0.2, ov.scale))
                let maxBox = min(w, h) * 0.46 * ovScale
                let imgAspect = max(0.1, img.size.width / max(1, img.size.height))
                let drawW = imgAspect >= 1 ? maxBox : maxBox * imgAspect
                let drawH = imgAspect >= 1 ? maxBox / imgAspect : maxBox
                cg.saveGState()
                cg.translateBy(x: w * 0.5 + CGFloat(ov.offsetX) * w, y: h * 0.5 + CGFloat(ov.offsetY) * h)
                cg.rotate(by: CGFloat(ov.rotationDeg) * .pi / 180.0)
                img.draw(in: CGRect(x: -drawW * 0.5, y: -drawH * 0.5, width: drawW, height: drawH))
                cg.restoreGState()
            }

            // Text effects, templates & styled text
            for t in active where t.kind == .text {
                let cx = w * 0.5 + CGFloat(t.offsetX) * w
                let cy = h * 0.5 + CGFloat(t.offsetY) * h
                let sc = CGFloat(max(0.25, t.scale))
                let rot = CGFloat(t.rotationDeg) * .pi / 180.0

                cg.saveGState()
                cg.translateBy(x: cx, y: cy)
                cg.rotate(by: rot)
                cg.scaleBy(x: sc, y: sc)

                if let fxImg = fxImages[t.id] {
                    let isTpl = (t.textTemplateSpecJson?.isEmpty == false)
                    let maxW = w * (isTpl ? 0.94 : 0.86)
                    let maxH = max(60, h * (isTpl ? 0.62 : 0.46))
                    let imgAspect = max(0.2, fxImg.size.width / max(1, fxImg.size.height))
                    let drawW = min(maxW, maxH * imgAspect)
                    let drawH = drawW / imgAspect
                    fxImg.draw(in: CGRect(x: -drawW * 0.5, y: -drawH * 0.5, width: drawW, height: drawH))
                } else {
                    drawStyledText(clip: t, canvasW: w, canvasH: h, cg: cg)
                }
                cg.restoreGState()
            }

            // Captions
            for cap in active where cap.kind == .caption {
                if let capImg = fxImages[cap.id] {
                    let maxW = w * 0.88
                    let maxH = max(48, h * 0.28)
                    let aspect = max(0.3, capImg.size.width / max(1, capImg.size.height))
                    let drawW = min(maxW, maxH * aspect)
                    let drawH = drawW / aspect
                    cg.saveGState()
                    cg.translateBy(x: w * 0.5 + CGFloat(cap.offsetX) * w, y: h * 0.5 + CGFloat(cap.offsetY) * h)
                    cg.rotate(by: CGFloat(cap.rotationDeg) * .pi / 180.0)
                    cg.scaleBy(x: CGFloat(max(0.25, cap.scale)), y: CGFloat(max(0.25, cap.scale)))
                    capImg.draw(in: CGRect(x: -drawW * 0.5, y: -drawH * 0.5, width: drawW, height: drawH))
                    cg.restoreGState()
                    continue
                }
                let font = UIFont.systemFont(ofSize: max(12, h * 0.055), weight: .semibold)
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: font,
                    .foregroundColor: UIColor.white
                ]
                let ns = cap.textContent as NSString
                let sz = ns.size(withAttributes: attrs)
                let padX: CGFloat = 10
                let padY: CGFloat = 5
                let rect = CGRect(x: (w - sz.width) * 0.5 - padX, y: h * 0.82 - sz.height * 0.5 - padY, width: sz.width + padX * 2, height: sz.height + padY * 2)
                let pill = UIBezierPath(roundedRect: rect, cornerRadius: 6)
                UIColor.black.withAlphaComponent(0.72).setFill()
                pill.fill()
                ns.draw(at: CGPoint(x: rect.minX + padX, y: rect.minY + padY), withAttributes: attrs)
            }
        }
    }

    private func decodeMediaFrame(clip: Clip, at projectSec: Double, maxHeight: UInt32) -> UIImage? {
        guard let path = clip.mediaAssetId, path.hasPrefix("/") else { return nil }
        if clip.kind == .image {
            return StudioThumbnailLoader.loadDownsampledLocalImage(path: path, maxDim: Int(max(240, maxHeight * 2)))
        }
        let localSec = max(0.0, clip.trimStartSec + (projectSec - clip.startTimeSec) * Double(max(0.1, clip.speed)))
        guard let raw = ClypraEngineHost.extractThumbnailRgba(path: path, timeSecs: localSec, maxHeight: max(96, maxHeight)),
              let provider = CGDataProvider(data: raw.data as CFData),
              let cg = CGImage(
                width: raw.width, height: raw.height,
                bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: raw.width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent
              ) else { return nil }
        return UIImage(cgImage: cg)
    }

    private func drawAspectFill(_ img: UIImage, in rect: CGRect) {
        let imgAspect = img.size.width / max(1, img.size.height)
        let boxAspect = rect.width / max(1, rect.height)
        var drawRect = rect
        if imgAspect > boxAspect {
            let newW = rect.height * imgAspect
            drawRect = CGRect(x: rect.midX - newW * 0.5, y: rect.minY, width: newW, height: rect.height)
        } else {
            let newH = rect.width / max(0.01, imgAspect)
            drawRect = CGRect(x: rect.minX, y: rect.midY - newH * 0.5, width: rect.width, height: newH)
        }
        img.draw(in: drawRect)
    }

    private func drawStyledText(clip: Clip, canvasW: CGFloat, canvasH: CGFloat, cg: CGContext) {
        let isTemplate = (clip.textTemplateId?.isEmpty == false)
        let sizeNorm = CGFloat(((clip.textFontSize ?? 22) - 14) / 26).clamped(to: 0...1)
        let fontPx = max(16, min(68, canvasW * (0.052 + sizeNorm * 0.036)))
        let fg = uiColor(clip.textColorHex ?? 0xFFFFFF)
        let font = UIFont.systemFont(ofSize: fontPx, weight: .bold)
        let txt = (clip.textContent.isEmpty ? clip.name : clip.textContent) as NSString
        let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: fg]
        let txtSize = txt.size(withAttributes: attrs)
        let padX: CGFloat = fontPx * 0.5
        let padY: CGFloat = fontPx * 0.28

        if isTemplate {
            let sub = (clip.textSubtitle ?? "") as NSString
            let subFont = UIFont.systemFont(ofSize: max(10, fontPx * 0.52), weight: .medium)
            let subAttrs: [NSAttributedString.Key: Any] = [.font: subFont, .foregroundColor: UIColor.white.withAlphaComponent(0.8)]
            let subSize = sub.length > 0 ? sub.size(withAttributes: subAttrs) : .zero
            let innerW = min(canvasW * 0.8, max(txtSize.width, subSize.width))
            let innerH = txtSize.height + (sub.length > 0 ? subSize.height + 2 : 0)
            let boxRect = CGRect(x: -(innerW * 0.5 + padX + 5), y: -(innerH * 0.5 + padY), width: innerW + padX * 2 + 10, height: innerH + padY * 2)
            let bg = UIBezierPath(roundedRect: boxRect, cornerRadius: 8)
            UIColor.black.withAlphaComponent(0.76).setFill()
            bg.fill()
            UIColor.white.withAlphaComponent(0.16).setStroke()
            bg.lineWidth = 1
            bg.stroke()
            let bar = UIBezierPath(roundedRect: CGRect(x: boxRect.minX + padX * 0.7, y: boxRect.minY + padY, width: 3.5, height: innerH), cornerRadius: 2)
            UIColor(red: 124/255, green: 196/255, blue: 232/255, alpha: 1).setFill()
            bar.fill()
            txt.draw(at: CGPoint(x: boxRect.minX + padX * 0.7 + 9, y: boxRect.minY + padY), withAttributes: attrs)
            if sub.length > 0 {
                sub.draw(at: CGPoint(x: boxRect.minX + padX * 0.7 + 9, y: boxRect.minY + padY + txtSize.height + 2), withAttributes: subAttrs)
            }
        } else {
            let showPill = (clip.textBgEnabled == true) || clip.textEffectStyle == "pill-dark" || clip.textEffectStyle == "pill-yellow"
            if showPill {
                let pillRect = CGRect(x: -txtSize.width * 0.5 - padX, y: -txtSize.height * 0.5 - padY, width: txtSize.width + padX * 2, height: txtSize.height + padY * 2)
                let pill = UIBezierPath(roundedRect: pillRect, cornerRadius: 7)
                (clip.textEffectStyle == "pill-yellow" ? UIColor(red: 250/255, green: 204/255, blue: 21/255, alpha: 1) : UIColor.black.withAlphaComponent(0.74)).setFill()
                pill.fill()
            }
            txt.draw(at: CGPoint(x: -txtSize.width * 0.5, y: -txtSize.height * 0.5), withAttributes: attrs)
        }
    }

    private func uiColor(_ hex: UInt32) -> UIColor {
        UIColor(
            red: CGFloat((hex >> 16) & 0xFF) / 255.0,
            green: CGFloat((hex >> 8) & 0xFF) / 255.0,
            blue: CGFloat(hex & 0xFF) / 255.0,
            alpha: 1.0
        )
    }

    private func blend(_ a: UIColor, _ b: UIColor, _ f: CGFloat) -> UIColor {
        var ar: CGFloat = 0, ag: CGFloat = 0, ab: CGFloat = 0, aa: CGFloat = 0
        var br: CGFloat = 0, bg: CGFloat = 0, bb: CGFloat = 0, ba: CGFloat = 0
        a.getRed(&ar, green: &ag, blue: &ab, alpha: &aa)
        b.getRed(&br, green: &bg, blue: &bb, alpha: &ba)
        return UIColor(red: ar + (br - ar) * f, green: ag + (bg - ag) * f, blue: ab + (bb - ab) * f, alpha: 1)
    }
}

private extension CGFloat {
    func clamped(to r: ClosedRange<CGFloat>) -> CGFloat {
        Swift.min(r.upperBound, Swift.max(r.lowerBound, self))
    }
}

/// Shared draft card poster thumbnail used on Home & Projects (reactive to `store.thumbnailVersion`).
struct ProjectPosterImage: View {
    @ObservedObject var store: PrototypeStore
    let project: Project
    var showPlayFallback: Bool = true
    @State private var thumb: UIImage? = nil

    var body: some View {
        let base = Color(hex: project.clips.first?.colorSeedHex ?? 0x2B3540)
        ZStack {
            LinearGradient(
                colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.44)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            if let img = thumb ?? ProjectThumbnailService.shared.cached(projectId: project.id) {
                Color(hex: 0x0A0D12)
                Image(uiImage: img)
                    .resizable()
                    .scaledToFit()
            } else if showPlayFallback {
                ClypraIcon(name: .play, size: 22).foregroundColor(.white.opacity(0.24))
            }
        }
        .clipped()
        .task(id: "\(project.id)#\(store.thumbnailVersion)#\(project.clips.count)") {
            if let hit = ProjectThumbnailService.shared.cached(projectId: project.id) {
                self.thumb = hit
                return
            }
            guard !project.clips.isEmpty else {
                self.thumb = nil
                return
            }
            ProjectThumbnailService.shared.captureAndSave(project: project, force: false) { rendered in
                if let rendered {
                    self.thumb = rendered
                }
            }
        }
    }
}
