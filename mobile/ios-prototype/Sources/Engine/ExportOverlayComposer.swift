import UIKit
import CoreImage

/// Pre-rasterizes EVERY visual overlay clip (Studio API text effects, animated text templates,
/// word-timed Studio captions, built-in styled text effects, lower-third template cards, and
/// image/PIP overlays) into trimmed upright bitmaps sized with the **EXACT** proportional math
/// of `PreviewCanvasView.swift` so exported video is 1:1 WYSIWYG with the live editor preview.
@MainActor
enum ExportOverlayComposer {
    struct PreparedOverlay: @unchecked Sendable {
        let startSec: Double
        let endSec: Double
        let image: CIImage // Pre-placed static image when not animated
        let blendMode: String
        let baseCGImage: CGImage?
        let targetSize: CGSize
        let clip: Clip?
        let inPreset: ClipMotionPreset?
        let outPreset: ClipMotionPreset?
        let loopPreset: ClipMotionPreset?
        let hasAnimation: Bool
        var kineticPlan: KineticChoreographyRuntime.BatchPlanEnvelope? = nil
        var kineticBeatImages: [String: CIImage]? = nil
        var kineticGatedNotices: [String] = []

        func imageAt(timeSec: Double, renderSize: CGSize) -> CIImage {
            if let plan = kineticPlan, let beatImgs = kineticBeatImages {
                let localT = max(0.0, timeSec - startSec)
                let beatStates = KineticChoreographyRuntime.states(in: plan, localTimeSec: localT)
                var composed = CIImage.empty()
                for st in beatStates {
                    guard st.opacity > 0.001, let baseCI = beatImgs[st.rasterKey] else { continue }
                    let transformed = KineticChoreographyRuntime.applyBeatState(
                        baseCI,
                        state: st,
                        renderSize: renderSize,
                        preblurInParityContext: true
                    )
                    composed = transformed.composited(over: composed)
                }
                return composed
            }
            guard hasAnimation, let cg = baseCGImage, let c = clip else { return image }
            let anim = ClipAnimationCatalog.evaluatePresets(
                inPreset: inPreset,
                outPreset: outPreset,
                loopPreset: loopPreset,
                animInDuration: c.animInDuration,
                animOutDuration: c.animOutDuration,
                animLoopSpeed: c.animLoopSpeed,
                startTimeSec: c.startTimeSec,
                durationSec: c.durationSec,
                playheadSec: timeSec
            )
            var ci = CIImage(cgImage: cg)
            let srcW = max(1.0, ci.extent.width)
            let srcH = max(1.0, ci.extent.height)
            let sxBase = targetSize.width / srcW
            let syBase = targetSize.height / srcH
            let sc = CGFloat(max(0.05, Double(c.scale) * anim.scaleMul))
            let fx: CGFloat = c.flipX ? -1.0 : 1.0
            let fy: CGFloat = c.flipY ? -1.0 : 1.0
            let rad = -CGFloat(Double(c.rotationDeg) + anim.rotationDeltaDeg) * .pi / 180.0
            // Match PreviewCanvasView dp-scaled translation proportionally to renderSize (360dp ref).
            let txScale = renderSize.width / 360.0
            let cx = renderSize.width * (0.5 + CGFloat(c.offsetX)) + CGFloat(anim.translateX) * txScale
            let cy = renderSize.height * (0.5 - CGFloat(c.offsetY)) - CGFloat(anim.translateY) * txScale
            let tx = CGAffineTransform(translationX: -ci.extent.midX, y: -ci.extent.midY)
                .concatenating(CGAffineTransform(scaleX: sxBase * sc * fx, y: syBase * sc * fy))
                .concatenating(CGAffineTransform(rotationAngle: rad))
                .concatenating(CGAffineTransform(translationX: cx, y: cy))
            ci = ci.transformed(by: tx)
            let alpha = CGFloat(max(0.0, min(1.0, Double(c.opacity) * anim.opacityMul)))
            if alpha < 0.999 {
                ci = ci.applyingFilter("CIColorMatrix", parameters: [
                    "inputAVector": CIVector(x: 0, y: 0, z: 0, w: alpha)
                ])
            }
            return ci
        }
    }

    /// Renders images carrying EXIF orientation metadata into an upright `.up` bitmap so
    /// `cgImage` / `CIImage` exports match the live preview orientation 1:1.
    private static func normalizedUprightImage(_ image: UIImage) -> UIImage {
        if image.imageOrientation == .up { return image }
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        let size = CGSize(width: max(1, image.size.width), height: max(1, image.size.height))
        return UIGraphicsImageRenderer(size: size, format: fmt).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    private static func makePrepared(
        startSec: Double,
        endSec: Double,
        image: UIImage,
        targetSize: CGSize,
        clip: Clip,
        renderSize: CGSize
    ) -> PreparedOverlay? {
        guard let ci = placeInCanvas(image: image, targetSize: targetSize, clip: clip, renderSize: renderSize) else {
            return nil
        }
        let cat = ClipAnimationCatalog.shared
        let pIn = cat.preset(id: clip.animInId)
        let pOut = cat.preset(id: clip.animOutId)
        let pLoop = cat.preset(id: clip.animLoopId)
        let animated = (pIn != nil || pOut != nil || pLoop != nil)
        return PreparedOverlay(
            startSec: startSec,
            endSec: endSec,
            image: ci,
            blendMode: clip.blendMode,
            baseCGImage: animated ? image.cgImage : nil,
            targetSize: targetSize,
            clip: animated ? clip : nil,
            inPreset: pIn,
            outPreset: pOut,
            loopPreset: pLoop,
            hasAnimation: animated
        )
    }

    static func prepareOverlays(
        clips: [Clip],
        hiddenTracks: Set<String>,
        baseVideoIds: Set<String>,
        renderSize: CGSize
    ) async -> [PreparedOverlay] {
        var result: [PreparedOverlay] = []
        let ordered = clips
            .filter { !hiddenTracks.contains($0.trackId) && !baseVideoIds.contains($0.id) }
            .sorted { $0.startTimeSec < $1.startTimeSec }

        for clip in ordered {
            let start = clip.startTimeSec
            let end = clip.startTimeSec + clip.durationSec
            switch clip.kind {
            case .image:
                guard let path = clip.mediaAssetId, let rawImg = UIImage(contentsOfFile: path) else { continue }
                let uiImg = normalizedUprightImage(rawImg)
                if let ov = makePrepared(startSec: start, endSec: end, image: uiImg, targetSize: computePipSize(imgSize: uiImg.size, renderSize: renderSize), clip: clip, renderSize: renderSize) {
                    result.append(ov)
                }

            case .caption:
                let raw = clip.textContent.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !raw.isEmpty else { continue }
                let kineticJson = (clip.textTemplateSpecJson ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !kineticJson.isEmpty && KineticChoreographyRuntime.isKineticTemplate(rawJson: kineticJson) {
                    let dur = max(0.5, clip.durationSec)
                    let controls = clip.textTemplateControlsJson ?? "{}"
                    if let requestJson = KineticChoreographyRuntime.buildBatchRequestJson(
                        templateRawJson: kineticJson,
                        controlsJson: controls,
                        text: raw,
                        durationSec: dur,
                        canvasWidth: Int(renderSize.width.rounded()),
                        canvasHeight: Int(renderSize.height.rounded()),
                        fps: 30.0
                    ), let plan = await awaitKineticBatch(requestJson: requestJson) {
                        var beatImages: [String: CIImage] = [:]
                        let outW = Int(renderSize.width.rounded())
                        let outH = Int(renderSize.height.rounded())
                        for beat in KineticChoreographyRuntime.uniqueBeats(in: plan) {
                            if let image = await awaitKineticBeat(
                                beatJson: beat.rawJson,
                                rasterKey: beat.rasterKey,
                                outputWidthPx: outW,
                                outputHeightPx: outH
                            ), let cgImage = image.cgImage {
                                beatImages[beat.rasterKey] = CIImage(cgImage: cgImage)
                            }
                        }
                        if !beatImages.isEmpty {
                            result.append(PreparedOverlay(
                                startSec: start,
                                endSec: end,
                                image: CIImage.empty(),
                                blendMode: clip.blendMode,
                                baseCGImage: nil,
                                targetSize: renderSize,
                                clip: clip,
                                inPreset: nil,
                                outPreset: nil,
                                loopPreset: nil,
                                hasAnimation: true,
                                kineticPlan: plan,
                                kineticBeatImages: beatImages
                            ))
                            continue
                        }
                    }
                    let message = "Kinetic caption failed to render on v\(TemplateRendererCompatibility.bundledRendererVersion)"
                    if let placeholder = renderUnsupportedTemplatePlaceholder(message: message, renderSize: renderSize),
                       let overlay = makePrepared(startSec: start, endSec: end, image: placeholder, targetSize: placeholder.size, clip: clip, renderSize: renderSize) {
                        result.append(overlay)
                    }
                    continue
                }
                let styleJson = clip.captionStyleJson ?? SubtitleTools.builtInStyles[0].toPresetJson()
                let dur = max(0.4, clip.durationSec)
                let words = raw.split { $0.isWhitespace }.map(String.init)
                let wordCount = max(1, words.count)
                let stepSec = dur / Double(wordCount)

                // Pre-render each unique active-word frame via the EXACT Studio JS caption engine.
                var renderedAny = false
                for idx in 0..<wordCount {
                    let segStart = start + Double(idx) * stepSec
                    let segEnd = idx == wordCount - 1 ? end : (start + Double(idx + 1) * stepSec)
                    let bmp = await awaitCaptionFrame(
                        text: raw,
                        styleJson: styleJson,
                        activeWordIdx: idx,
                        durationMs: dur * 1000.0
                    )
                    if let bmp {
                        renderedAny = true
                        let fitSize = aspectFit(
                            src: bmp.size,
                            maxW: renderSize.width * 0.88,
                            maxH: max(44.0, renderSize.height * 0.28)
                        )
                        if let ov = makePrepared(startSec: segStart, endSec: segEnd, image: bmp, targetSize: fitSize, clip: clip, renderSize: renderSize) {
                            result.append(ov)
                        }
                    }
                }
                if !renderedAny, let fallback = renderFallbackCaption(text: raw, renderSize: renderSize) {
                    if let ov = makePrepared(startSec: start, endSec: end, image: fallback, targetSize: fallback.size, clip: clip, renderSize: renderSize) {
                        result.append(ov)
                    }
                }

            case .text:
                let styleId = (clip.textEffectStyle ?? "none").lowercased()
                let tplRaw = (clip.textTemplateSpecJson ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

                if !tplRaw.isEmpty {
                    // Fail explicitly with a labeled placeholder if the template requires a newer renderer
                    // than our frozen 1.6.0 bundle — NEVER silently fall back to styled text.
                    switch TemplateRendererCompatibility.resolveTemplateExportAction(rawJson: tplRaw) {
                    case .unsupportedPlaceholder(_, let message):
                        if let placeholder = renderUnsupportedTemplatePlaceholder(message: message, renderSize: renderSize) {
                            if let ov = makePrepared(startSec: start, endSec: end, image: placeholder, targetSize: placeholder.size, clip: clip, renderSize: renderSize) {
                                result.append(ov)
                            }
                        }
                        continue
                    case .renderTemplate:
                        break
                    }
                    // M1b: v4 kinetic choreography templates run on the frozen 1.7.0 engine bundle
                    // using ONE batched solve per clip + retained per-beat bitmaps at export scale.
                    if KineticChoreographyRuntime.isKineticTemplate(rawJson: tplRaw) {
                        let dur = max(0.5, clip.durationSec)
                        let ctrl = clip.textTemplateControlsJson ?? "{}"
                        let gatedNotices = KineticChoreographyRuntime.detectGatedNotices(rawJson: tplRaw, controlsJson: ctrl)
                        if !gatedNotices.isEmpty {
                            NSLog("[KineticExport] Gated notices for clip %@: %@", clip.id, gatedNotices.joined(separator: "; "))
                        }
                        if let reqJson = KineticChoreographyRuntime.buildBatchRequestJson(
                            templateRawJson: tplRaw,
                            controlsJson: ctrl,
                            text: clip.textContent,
                            durationSec: dur,
                            canvasWidth: Int(renderSize.width.rounded()),
                            canvasHeight: Int(renderSize.height.rounded()),
                            fps: 30.0
                        ), let envelope = await awaitKineticBatch(requestJson: reqJson) {
                            var beatImages: [String: CIImage] = [:]
                            let outW = Int(renderSize.width.rounded())
                            let outH = Int(renderSize.height.rounded())
                            for beat in KineticChoreographyRuntime.uniqueBeats(in: envelope) {
                                if let uiImg = await awaitKineticBeat(
                                    beatJson: beat.rawJson,
                                    rasterKey: beat.rasterKey,
                                    outputWidthPx: outW,
                                    outputHeightPx: outH
                                ), let cg = uiImg.cgImage {
                                    beatImages[beat.rasterKey] = CIImage(cgImage: cg)
                                }
                            }
                            if !beatImages.isEmpty {
                                result.append(PreparedOverlay(
                                    startSec: start,
                                    endSec: end,
                                    image: CIImage.empty(),
                                    blendMode: clip.blendMode,
                                    baseCGImage: nil,
                                    targetSize: renderSize,
                                    clip: clip,
                                    inPreset: nil,
                                    outPreset: nil,
                                    loopPreset: nil,
                                    hasAnimation: true,
                                    kineticPlan: envelope,
                                    kineticBeatImages: beatImages,
                                    kineticGatedNotices: gatedNotices
                                ))
                                continue
                            }
                        }
                        // Explicit placeholder on kinetic failure — never silently fall back to styled text.
                        let failMsg = "Kinetic template failed to render on v\(TemplateRendererCompatibility.bundledRendererVersion)"
                        if let ph = renderUnsupportedTemplatePlaceholder(message: failMsg, renderSize: renderSize),
                           let ov = makePrepared(startSec: start, endSec: end, image: ph, targetSize: ph.size, clip: clip, renderSize: renderSize) {
                            result.append(ov)
                        }
                        continue
                    }
                    // Animated Studio Text Template: sample frame windows across clip duration.
                    let dur = max(0.5, clip.durationSec)
                    let ctrl = clip.textTemplateControlsJson ?? "{}"
                    let sampleFps: Double = dur <= 6.0 ? 12.0 : (dur <= 12.0 ? 8.0 : 5.0)
                    let step = 1.0 / sampleFps
                    let count = max(1, Int(ceil(dur * sampleFps)))
                    var lastImg: UIImage? = nil
                    for i in 0..<count {
                        let localT = min(dur, Double(i) * step)
                        let qTime = StudioTextEffectRenderer.quantizeTemplateTime(localT, durationSec: dur)
                        let img = await awaitTemplateFrame(
                            rawJson: tplRaw,
                            controlsJson: ctrl,
                            timeSec: qTime,
                            durationSec: dur
                        ) ?? lastImg
                        if let img {
                            lastImg = img
                            let fitSize = aspectFit(
                                src: img.size,
                                maxW: renderSize.width * 0.94,
                                maxH: max(72.0, renderSize.height * 0.62)
                            )
                            let segStart = start + Double(i) * step
                            let segEnd = i == count - 1 ? end : min(end, start + Double(i + 1) * step)
                            if let ov = makePrepared(startSec: segStart, endSec: segEnd, image: img, targetSize: fitSize, clip: clip, renderSize: renderSize) {
                                result.append(ov)
                            }
                        }
                    }
                    if lastImg == nil, let card = renderStyledTextBitmap(clip: clip, renderSize: renderSize) {
                        if let ov = makePrepared(startSec: start, endSec: end, image: card, targetSize: card.size, clip: clip, renderSize: renderSize) {
                            result.append(ov)
                        }
                    }
                } else if styleId == "api-spec",
                          let spec = TextEffectRenderSpec.fromJsonString(clip.textEffectSpecJson),
                          let rawJson = spec.rawJson, !rawJson.isEmpty {
                    let headline = clip.textContent.isEmpty ? "Title" : clip.textContent
                    if let img = await awaitTextEffect(rawJson: rawJson, text: headline) {
                        let fitSize = aspectFit(
                            src: img.size,
                            maxW: renderSize.width * 0.86,
                            maxH: max(60.0, renderSize.height * 0.46)
                        )
                        if let ov = makePrepared(startSec: start, endSec: end, image: img, targetSize: fitSize, clip: clip, renderSize: renderSize) {
                            result.append(ov)
                        }
                    } else if let fallback = renderStyledTextBitmap(clip: clip, renderSize: renderSize) {
                        if let ov = makePrepared(startSec: start, endSec: end, image: fallback, targetSize: fallback.size, clip: clip, renderSize: renderSize) {
                            result.append(ov)
                        }
                    }
                } else {
                    if let img = renderStyledTextBitmap(clip: clip, renderSize: renderSize) {
                        if let ov = makePrepared(startSec: start, endSec: end, image: img, targetSize: img.size, clip: clip, renderSize: renderSize) {
                            result.append(ov)
                        }
                    }
                }

            default:
                continue
            }
        }
        return result
    }

    /// Exact Preview Canvas proportional formula for `text` + built-in effects + lower-third cards.
    private static func renderStyledTextBitmap(clip: Clip, renderSize: CGSize) -> UIImage? {
        let cW = max(120.0, renderSize.width)
        let safeW = cW * 0.86
        let styleId = (clip.textEffectStyle ?? "none").lowercased()
        let sizeNorm = CGFloat(max(0.0, min(1.0, ((clip.textFontSize ?? 22.0) - 14.0) / 26.0)))
        let fontPx = cW * (0.052 + sizeNorm * 0.036)
        let strokeW = max(2.0, fontPx * 0.095)
        let customLetterSpacing = CGFloat(clip.textLetterSpacing ?? 0.0) * (cW / 360.0)
        let tracking: CGFloat = (styleId == "cinema" ? fontPx * 0.14 : 0.0) + customLetterSpacing
        let customStrokeW = CGFloat(max(0.0, clip.textStrokeWidth ?? 0.0)) * (cW / 360.0)
        let customStrokeColor = UIColor(hex: clip.textStrokeColorHex ?? 0x000000)
        let customBgOpacity = CGFloat(max(0.0, min(1.0, clip.textBgOpacity ?? 0.74)))
        let customBgRadius: CGFloat = {
            if let r = clip.textBgRadius { return max(0.0, CGFloat(r) * (cW / 360.0)) }
            return fontPx * 0.34
        }()
        let rawHeadline = clip.textContent.isEmpty ? "Title" : clip.textContent
        let headline = styleId == "cinema" ? rawHeadline.uppercased() : rawHeadline
        let subtitle = clip.textSubtitle ?? ""
        let isTemplateCard = !(clip.textTemplateId ?? "").isEmpty
        let padH = fontPx * 0.52
        let padV = fontPx * 0.26
        let pillRadius = customBgRadius
        let accentBarW = max(3.0, cW * 0.0083)
        let barGap = fontPx * 0.42
        let subGap = fontPx * 0.12

        let nsAlign: NSTextAlignment = {
            switch clip.textAlign {
            case "left": return .left
            case "right": return .right
            default: return .center
            }
        }()
        let fgColor: UIColor = {
            if styleId == "gold" { return UIColor(hex: 0xFCD34D) }
            if styleId == "pill-yellow" { return UIColor(hex: 0x0B0E12) }
            return UIColor(hex: clip.textColorHex ?? 0xFFFFFF)
        }()

        let isHeavy = ["glitch", "outline", "outline-light", "gold"].contains(styleId)
        let headFont: UIFont = {
            if let base = UIFont(name: ClypraFont.familyName, size: fontPx) {
                let traits: [UIFontDescriptor.TraitKey: Any] = [.weight: isHeavy ? UIFont.Weight.heavy : UIFont.Weight.bold]
                let desc = base.fontDescriptor.addingAttributes([.traits: traits])
                return UIFont(descriptor: desc, size: fontPx)
            }
            return UIFont.systemFont(ofSize: fontPx, weight: isHeavy ? .heavy : .bold)
        }()
        let subFont: UIFont = {
            if let base = UIFont(name: ClypraFont.familyName, size: fontPx * 0.60) {
                let desc = base.fontDescriptor.addingAttributes([.traits: [UIFontDescriptor.TraitKey.weight: UIFont.Weight.medium]])
                return UIFont(descriptor: desc, size: fontPx * 0.60)
            }
            return UIFont.systemFont(ofSize: fontPx * 0.60, weight: .medium)
        }()
        let para = NSMutableParagraphStyle()
        para.alignment = nsAlign
        para.lineBreakMode = .byWordWrapping

        let hasBox = isTemplateCard || clip.textBgEnabled == true || styleId == "pill-dark" || styleId == "pill-yellow"
        let innerMaxW = max(40.0, ceil(safeW - (hasBox ? padH * 2 : fontPx * 0.3) - (isTemplateCard ? (accentBarW + barGap) : 0)) + 2.0)

        let headMeasure = NSAttributedString(
            string: headline,
            attributes: [.font: headFont, .kern: tracking, .paragraphStyle: para]
        ).boundingRect(
            with: CGSize(width: innerMaxW, height: renderSize.height * 0.65),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            context: nil
        )
        let subMeasure: CGRect = subtitle.isEmpty ? .zero : NSAttributedString(
            string: subtitle,
            attributes: [.font: subFont, .paragraphStyle: para]
        ).boundingRect(
            with: CGSize(width: innerMaxW, height: renderSize.height * 0.25),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            context: nil
        )

        let strokePad = customStrokeW * 2.0
        let textW = max(ceil(headMeasure.width) + strokePad + 4.0, ceil(subMeasure.width) + 2.0)
        let headDrawH = ceil(headMeasure.height) + strokePad + 4.0
        let subDrawH = subtitle.isEmpty ? 0.0 : (ceil(subMeasure.height) + 4.0)
        let textH = headDrawH + (subtitle.isEmpty ? 0 : (subGap + subDrawH))
        let bleed = ceil(fontPx * 0.32 + strokePad) // room for neon glow, glitch offset, and thick strokes
        let contentW = textW + (isTemplateCard ? (accentBarW + barGap) : 0)
        let boxW = contentW + (hasBox ? padH * 2 : 0)
        let valign = (clip.textValign ?? "center").lowercased()
        let rawBoxH = textH + (hasBox ? padV * 2 : 0)
        let boxH = (hasBox && valign != "center") ? max(rawBoxH, fontPx * 2.8) : rawBoxH
        let totalW = ceil(boxW + bleed * 2)
        let totalH = ceil(boxH + bleed * 2)

        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: totalW, height: totalH), format: fmt)
        return renderer.image { ctx in
            let gc = ctx.cgContext
            let boxRect = CGRect(x: bleed, y: bleed, width: boxW, height: boxH)

            if isTemplateCard {
                let path = UIBezierPath(roundedRect: boxRect, cornerRadius: pillRadius)
                UIColor.black.withAlphaComponent(0.72).setFill()
                path.fill()
                UIColor.white.withAlphaComponent(0.16).setStroke()
                path.lineWidth = max(1.0, cW * 0.002)
                path.stroke()

                let barH = subtitle.isEmpty ? fontPx * 1.1 : fontPx * 1.9
                let barRect = CGRect(
                    x: boxRect.minX + padH,
                    y: boxRect.midY - barH / 2,
                    width: accentBarW,
                    height: barH
                )
                let barPath = UIBezierPath(roundedRect: barRect, cornerRadius: accentBarW / 2)
                (styleId == "gold" ? UIColor(hex: 0xFBBF24) : UIColor(hex: 0x7CC4E8)).setFill()
                barPath.fill()
            } else if hasBox {
                let path = UIBezierPath(roundedRect: boxRect, cornerRadius: pillRadius)
                let bg = styleId == "pill-yellow"
                    ? UIColor(hex: 0xFACC15).withAlphaComponent(customBgOpacity)
                    : UIColor.black.withAlphaComponent(customBgOpacity)
                bg.setFill()
                path.fill()
            }

            let textOriginX = boxRect.minX + (hasBox ? padH : 0) + (isTemplateCard ? (accentBarW + barGap) : 0)
            let extraH = max(0, boxH - (textH + (hasBox ? padV * 2 : 0)))
            let valignShiftY: CGFloat = {
                switch valign {
                case "top": return 0
                case "bottom": return extraH
                default: return extraH / 2.0
                }
            }()
            let textOriginY = boxRect.minY + (hasBox ? padV : 0) + valignShiftY
            let headRect = CGRect(x: textOriginX, y: textOriginY, width: textW, height: headDrawH)

            func drawText(_ text: String, rect: CGRect, color: UIColor, strokeColor: UIColor? = nil, strokeWidth: CGFloat = 0, offset: CGPoint = .zero) {
                var a: [NSAttributedString.Key: Any] = [
                    .font: headFont,
                    .kern: tracking,
                    .foregroundColor: color,
                    .paragraphStyle: para
                ]
                if let sc = strokeColor, strokeWidth > 0 {
                    a[.strokeColor] = sc
                    a[.strokeWidth] = NSNumber(value: Float(strokeWidth / max(1, fontPx) * 100.0))
                }
                gc.setLineJoin(.round)
                gc.setLineCap(.round)
                gc.setMiterLimit(2.0)
                let r = rect.offsetBy(dx: offset.x, dy: offset.y)
                NSAttributedString(string: text, attributes: a).draw(in: r)
            }

            switch styleId {
            case "glitch":
                let off = max(2.0, fontPx * 0.068)
                drawText(headline, rect: headRect, color: UIColor(hex: 0x22D3EE).withAlphaComponent(0.85), offset: CGPoint(x: -off, y: -off * 0.25))
                drawText(headline, rect: headRect, color: UIColor(hex: 0xF43F5E).withAlphaComponent(0.85), offset: CGPoint(x: off, y: off * 0.25))
                drawText(headline, rect: headRect, color: fgColor)
            case "outline":
                drawText(headline, rect: headRect, color: .black, strokeColor: .black, strokeWidth: strokeW * 1.9)
                drawText(headline, rect: headRect, color: fgColor)
            case "outline-light":
                drawText(headline, rect: headRect, color: .white, strokeColor: .white, strokeWidth: strokeW * 1.9)
                drawText(headline, rect: headRect, color: fgColor)
            case "gold":
                gc.saveGState()
                gc.setShadow(offset: CGSize(width: 0, height: fontPx * 0.06), blur: fontPx * 0.18, color: UIColor(hex: 0xF59E0B).withAlphaComponent(0.55).cgColor)
                drawText(headline, rect: headRect, color: UIColor(hex: 0xB45309), strokeColor: UIColor(hex: 0xB45309), strokeWidth: strokeW * 1.4)
                gc.restoreGState()
                drawText(headline, rect: headRect, color: UIColor(hex: 0xFCD34D))
            case "neon":
                gc.saveGState()
                gc.setShadow(offset: .zero, blur: fontPx * 0.55, color: UIColor(hex: 0xA855F7).withAlphaComponent(0.75).cgColor)
                drawText(headline, rect: headRect, color: fgColor)
                gc.restoreGState()
                gc.saveGState()
                gc.setShadow(offset: .zero, blur: fontPx * 0.32, color: UIColor(hex: 0x7CC4E8).withAlphaComponent(0.95).cgColor)
                drawText(headline, rect: headRect, color: fgColor)
                gc.restoreGState()
            case "retro":
                gc.saveGState()
                gc.setShadow(offset: CGSize(width: fontPx * 0.1, height: fontPx * 0.1), blur: 0, color: UIColor(hex: 0xE11D48).cgColor)
                drawText(headline, rect: headRect, color: fgColor)
                gc.restoreGState()
            case "shadow-hard":
                gc.saveGState()
                gc.setShadow(offset: CGSize(width: fontPx * 0.1, height: fontPx * 0.1), blur: 0, color: UIColor.black.cgColor)
                drawText(headline, rect: headRect, color: fgColor)
                gc.restoreGState()
            case "shadow-soft":
                gc.saveGState()
                gc.setShadow(offset: .zero, blur: fontPx * 0.28, color: UIColor.white.withAlphaComponent(0.72).cgColor)
                drawText(headline, rect: headRect, color: fgColor)
                gc.restoreGState()
            case "pill-yellow", "pill-dark":
                drawText(headline, rect: headRect, color: fgColor)
            default:
                gc.saveGState()
                gc.setShadow(offset: CGSize(width: 0, height: fontPx * 0.05), blur: fontPx * 0.12, color: UIColor.black.withAlphaComponent(0.45).cgColor)
                if customStrokeW > 0.25 {
                    drawText(headline, rect: headRect, color: customStrokeColor, strokeColor: customStrokeColor, strokeWidth: customStrokeW * 2.0)
                }
                drawText(headline, rect: headRect, color: fgColor)
                gc.restoreGState()
            }

            if !subtitle.isEmpty {
                let subRect = CGRect(x: textOriginX, y: textOriginY + headDrawH + subGap, width: textW, height: subDrawH)
                let subAttrs: [NSAttributedString.Key: Any] = [
                    .font: subFont,
                    .foregroundColor: UIColor.white.withAlphaComponent(0.80),
                    .paragraphStyle: para
                ]
                NSAttributedString(string: subtitle, attributes: subAttrs).draw(in: subRect)
            }
        }
    }

    private static func renderFallbackCaption(text: String, renderSize: CGSize) -> UIImage? {
        let fontPx = max(24.0, renderSize.width * 0.048)
        let font = UIFont.systemFont(ofSize: fontPx, weight: .heavy)
        let maxW = renderSize.width * 0.88
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: UIColor(hex: 0xFACC15),
            .paragraphStyle: para
        ]
        let str = NSAttributedString(string: text.uppercased(), attributes: attrs)
        let bounds = str.boundingRect(with: CGSize(width: maxW, height: renderSize.height * 0.28), options: [.usesLineFragmentOrigin], context: nil)
        let padX = fontPx * 0.55
        let padY = fontPx * 0.28
        let size = CGSize(width: ceil(bounds.width + padX * 2), height: ceil(bounds.height + padY * 2))
        let fmt = UIGraphicsImageRendererFormat(); fmt.scale = 1.0; fmt.opaque = false
        return UIGraphicsImageRenderer(size: size, format: fmt).image { _ in
            UIColor.black.withAlphaComponent(0.76).setFill()
            UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: fontPx * 0.26).fill()
            str.draw(in: CGRect(x: padX, y: padY, width: ceil(bounds.width), height: ceil(bounds.height) + 4))
        }
    }

    /// Places a trimmed upright `UIImage` into **CoreImage bottom-left canvas space** applying exact
    /// Preview Canvas `scale`, `flipX`, `flipY`, `rotationDeg`, `offsetX`, `offsetY`, and `opacity`.
    private static func placeInCanvas(
        image: UIImage,
        targetSize: CGSize,
        clip: Clip,
        renderSize: CGSize
    ) -> CIImage? {
        guard let cg = image.cgImage else { return nil }
        var ci = CIImage(cgImage: cg)
        let srcW = max(1.0, ci.extent.width)
        let srcH = max(1.0, ci.extent.height)
        let sxBase = targetSize.width / srcW
        let syBase = targetSize.height / srcH
        let sc = CGFloat(max(0.1, clip.scale))
        let fx: CGFloat = clip.flipX ? -1.0 : 1.0
        let fy: CGFloat = clip.flipY ? -1.0 : 1.0
        // Preview Canvas positive rotationDeg is clockwise on screen; CoreImage Y-up positive is CCW.
        let rad = -CGFloat(clip.rotationDeg) * .pi / 180.0
        let cx = renderSize.width * (0.5 + CGFloat(clip.offsetX))
        let cy = renderSize.height * (0.5 - CGFloat(clip.offsetY))

        let tx = CGAffineTransform(translationX: -ci.extent.midX, y: -ci.extent.midY)
            .concatenating(CGAffineTransform(scaleX: sxBase * sc * fx, y: syBase * sc * fy))
            .concatenating(CGAffineTransform(rotationAngle: rad))
            .concatenating(CGAffineTransform(translationX: cx, y: cy))
        ci = ci.transformed(by: tx)

        let alpha = CGFloat(max(0.0, min(1.0, clip.opacity)))
        if alpha < 0.999 {
            ci = ci.applyingFilter("CIColorMatrix", parameters: [
                "inputAVector": CIVector(x: 0, y: 0, z: 0, w: alpha)
            ])
        }
        return ci
    }

    private static func computePipSize(imgSize: CGSize, renderSize: CGSize) -> CGSize {
        let maxW = renderSize.width * 0.65
        let maxH = renderSize.height * 0.35
        return aspectFit(src: imgSize, maxW: maxW, maxH: maxH)
    }

    /// Explicit labeled placeholder rendered whenever a template requires a newer
    /// `rendererVersion` than the bundled engine supports (no silent fallback to styled text).
    private static func renderUnsupportedTemplatePlaceholder(message: String, renderSize: CGSize) -> UIImage? {
        let w = max(240.0, renderSize.width * 0.72)
        let h = max(96.0, renderSize.height * 0.16)
        let size = CGSize(width: w, height: h)
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        return UIGraphicsImageRenderer(size: size, format: fmt).image { ctx in
            let rect = CGRect(origin: .zero, size: size).insetBy(dx: 2, dy: 2)
            let path = UIBezierPath(roundedRect: rect, cornerRadius: max(10, h * 0.14))
            UIColor(red: 0.09, green: 0.09, blue: 0.12, alpha: 0.90).setFill()
            path.fill()
            UIColor(red: 0.96, green: 0.62, blue: 0.04, alpha: 0.95).setStroke()
            path.lineWidth = max(2.0, h * 0.025)
            path.stroke()

            let style = NSMutableParagraphStyle()
            style.alignment = .center
            let fontSize = max(14.0, min(34.0, h * 0.22))
            let attrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: fontSize, weight: .semibold),
                .foregroundColor: UIColor(red: 0.99, green: 0.89, blue: 0.54, alpha: 1.0),
                .paragraphStyle: style,
            ]
            let ns = message as NSString
            let textRect = ns.boundingRect(
                with: CGSize(width: rect.width - 28, height: rect.height - 16),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                attributes: attrs,
                context: nil
            )
            let drawRect = CGRect(
                x: rect.minX + 14,
                y: rect.midY - textRect.height * 0.5,
                width: rect.width - 28,
                height: textRect.height + 2
            )
            ns.draw(in: drawRect, withAttributes: attrs)
        }
    }

    private static func aspectFit(src: CGSize, maxW: CGFloat, maxH: CGFloat) -> CGSize {
        let aspect = max(0.15, src.width / max(1.0, src.height))
        let w = min(maxW, maxH * aspect)
        return CGSize(width: w, height: w / aspect)
    }

    private static func awaitTextEffect(rawJson: String, text: String) async -> UIImage? {
        if let hit = StudioTextEffectRenderer.shared.cached(rawJson: rawJson, text: text) { return hit }
        return await withCheckedContinuation { cont in
            let resumed = LockedFlag()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                if resumed.trySet() { cont.resume(returning: nil) }
            }
            StudioTextEffectRenderer.shared.render(rawJson: rawJson, text: text) { img in
                if resumed.trySet() { cont.resume(returning: img) }
            }
        }
    }

    private static func awaitTemplateFrame(rawJson: String, controlsJson: String, timeSec: Double, durationSec: Double) async -> UIImage? {
        if let hit = StudioTextEffectRenderer.shared.cachedTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: timeSec, durationSec: durationSec) {
            return hit
        }
        return await withCheckedContinuation { cont in
            let resumed = LockedFlag()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 3_500_000_000)
                if resumed.trySet() { cont.resume(returning: nil) }
            }
            StudioTextEffectRenderer.shared.renderTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: timeSec, durationSec: durationSec) { img in
                if resumed.trySet() { cont.resume(returning: img) }
            }
        }
    }

    private static func awaitCaptionFrame(text: String, styleJson: String, activeWordIdx: Int, durationMs: Double) async -> UIImage? {
        if let hit = StudioTextEffectRenderer.shared.cachedCaptionFrame(text: text, styleJson: styleJson, activeWordIdx: activeWordIdx) {
            return hit
        }
        return await withCheckedContinuation { cont in
            let resumed = LockedFlag()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 3_500_000_000)
                if resumed.trySet() { cont.resume(returning: nil) }
            }
            StudioTextEffectRenderer.shared.renderCaptionFrame(text: text, styleJson: styleJson, activeWordIdx: activeWordIdx, durationMs: durationMs) { img in
                if resumed.trySet() { cont.resume(returning: img) }
            }
        }
    }

    private static func awaitKineticBatch(requestJson: String) async -> KineticChoreographyRuntime.BatchPlanEnvelope? {
        if let hit = StudioTextEffectRenderer.shared.cachedKineticBatch(requestJson: requestJson) {
            return hit
        }
        return await withCheckedContinuation { cont in
            let resumed = LockedFlag()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                if resumed.trySet() { cont.resume(returning: nil) }
            }
            StudioTextEffectRenderer.shared.solveKineticBatch(requestJson: requestJson) { env in
                if resumed.trySet() { cont.resume(returning: env) }
            }
        }
    }

    private static func awaitKineticBeat(beatJson: String, rasterKey: String, outputWidthPx: Int, outputHeightPx: Int) async -> UIImage? {
        if let hit = StudioTextEffectRenderer.shared.cachedKineticBeat(rasterKey: rasterKey, outputWidthPx: outputWidthPx, outputHeightPx: outputHeightPx) {
            return hit
        }
        return await withCheckedContinuation { cont in
            let resumed = LockedFlag()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                if resumed.trySet() { cont.resume(returning: nil) }
            }
            StudioTextEffectRenderer.shared.renderKineticBeat(beatJson: beatJson, rasterKey: rasterKey, outputWidthPx: outputWidthPx, outputHeightPx: outputHeightPx) { img in
                if resumed.trySet() { cont.resume(returning: img) }
            }
        }
    }

    private final class LockedFlag: @unchecked Sendable {
        private let lock = NSLock()
        private var done = false
        func trySet() -> Bool {
            lock.lock(); defer { lock.unlock() }
            if done { return false }
            done = true
            return true
        }
    }
}

private extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255.0,
            green: CGFloat((hex >> 8) & 0xFF) / 255.0,
            blue: CGFloat(hex & 0xFF) / 255.0,
            alpha: 1.0
        )
    }
}
