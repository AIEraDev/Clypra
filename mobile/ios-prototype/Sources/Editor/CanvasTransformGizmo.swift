import SwiftUI

/// Live magnetic snap & safe-zone state emitted during an active canvas gesture.
/// Ported from desktop `nativeEditorOverlay.ts` (`resolveSnapGuidePositions`).
struct LiveElementTransform: Equatable {
    var offsetX: Float
    var offsetY: Float
    var scale: Float
    var rotationDeg: Float
}

struct CanvasSnapGuides: Equatable {
    var isDragging: Bool = false
    var snappedX: Bool = false
    var snappedY: Bool = false
    /// Normalized canvas X guide line (`0.0` = left edge, `0.5` = center, `1.0` = right edge).
    var snapGuideX: Float? = nil
    /// Normalized canvas Y guide line (`0.0` = top edge, `0.5` = center, `1.0` = bottom edge).
    var snapGuideY: Float? = nil
    var angleDegrees: Float? = nil
    var hudLabel: String? = nil
}

/// Overlay drawn on the preview canvas only while an element is actively being
/// moved, resized, or rotated (dashed 86% safe margin, white center snap lines, angle pill).
struct CanvasSnapGuideOverlay: View {
    let guides: CanvasSnapGuides
    let accent: Color

    var body: some View {
        if guides.isDragging {
            GeometryReader { geo in
                let w = geo.size.width
                let h = geo.size.height
                ZStack {
                    // 86% safe-zone guide shown only while actively manipulating
                    Rectangle()
                        .strokeBorder(
                            Color.white.opacity(0.22),
                            style: StrokeStyle(lineWidth: 0.75, dash: [4, 4])
                        )
                        .frame(width: w * 0.86, height: h * 0.72)
                        .position(x: w / 2, y: h * 0.46)

                    // Vertical snap line (left edge, center, or right edge)
                    if guides.snappedX {
                        let gx = CGFloat(guides.snapGuideX ?? 0.5)
                        let px = max(0.75, min(w - 0.75, w * gx))
                        let isEdge = abs(gx - 0.5) > 0.1
                        Rectangle()
                            .fill(isEdge ? accent : Color.white)
                            .frame(width: isEdge ? 1.5 : 1, height: h)
                            .shadow(color: (isEdge ? accent : Color.white).opacity(0.85), radius: 4)
                            .position(x: px, y: h / 2)
                    }

                    // Horizontal snap line (top edge, center, or bottom edge)
                    if guides.snappedY {
                        let gy = CGFloat(guides.snapGuideY ?? 0.5)
                        let py = max(0.75, min(h - 0.75, h * gy))
                        let isEdge = abs(gy - 0.5) > 0.1
                        Rectangle()
                            .fill(isEdge ? accent : Color.white)
                            .frame(width: w, height: isEdge ? 1.5 : 1)
                            .shadow(color: (isEdge ? accent : Color.white).opacity(0.85), radius: 4)
                            .position(x: w / 2, y: py)
                    }

                    // Corner snap indicator dot when locked flush to both an X edge and a Y edge
                    if guides.snappedX && guides.snappedY,
                       let gx = guides.snapGuideX, let gy = guides.snapGuideY,
                       abs(gx - 0.5) > 0.1 && abs(gy - 0.5) > 0.1 {
                        Circle()
                            .fill(accent)
                            .frame(width: 8, height: 8)
                            .overlay(Circle().stroke(Color.white, lineWidth: 1.5))
                            .shadow(color: accent.opacity(0.9), radius: 5)
                            .position(
                                x: max(4, min(w - 4, w * CGFloat(gx))),
                                y: max(4, min(h - 4, h * CGFloat(gy)))
                            )
                    }

                    // Floating live HUD badge shown ONLY while actively resizing/rotating
                    if let text = guides.hudLabel ?? guides.angleDegrees.map({ "\(Int($0.rounded()))°" }) {
                        Text(text)
                            .font(ClypraFont.mono(10.5))
                            .fontWeight(.bold)
                            .foregroundColor(Color(hex: 0x08121A))
                            .padding(.horizontal, 9)
                            .padding(.vertical, 3)
                            .background(Color.white)
                            .clipShape(Capsule())
                            .shadow(color: .black.opacity(0.45), radius: 4, y: 1)
                            .position(x: w / 2, y: max(18, h * 0.08))
                    }
                }
            }
            .allowsHitTesting(false)
            .transition(.opacity)
        }
    }
}

/// Shared CapCut-style direct-manipulation transform gizmo anchored on zero-size corner vertices:
/// - TL (`✕`): delete/remove element
/// - BL (`⧉`): duplicate element
/// - TR (`✎`): edit text (shown for text/template elements only)
/// - BR (`⤢`): hold & drag to simultaneously RESIZE and ROTATE around center (with angle snap + haptic)
/// Plus 1-finger move and 2-finger pinch/rotate anywhere on the element.
struct CanvasTransformGizmo<Content: View>: View {
    let clip: Clip
    let isSelected: Bool
    let canvasSize: CGSize
    let accent: Color
    let onSelect: () -> Void
    let onEdit: (() -> Void)?
    let onDelete: () -> Void
    let onDuplicate: () -> Void
    let onCommitTransform: (_ offsetX: Float, _ offsetY: Float, _ scale: Float, _ rotationDeg: Float) -> Void
    let onGuidesChanged: (CanvasSnapGuides) -> Void
    let onSnapHaptic: () -> Void
    var isChromeOnly: Bool = false
    var onLiveTransform: ((LiveElementTransform?) -> Void)? = nil
    @ViewBuilder let content: () -> Content

    private enum HandleLockMode { case undecided, resizeOnly, rotateOnly }

    @State private var boxSize: CGSize = CGSize(width: 140, height: 48)
    @State private var dragDelta: CGSize = .zero
    @State private var pinchScale: CGFloat = 1.0
    @State private var twistDeg: Double = 0.0
    @State private var handleScale: CGFloat = 1.0
    @State private var handleRotDeg: Double = 0.0
    @State private var handleStartVec: CGSize? = nil
    @State private var handleLock: HandleLockMode = .undecided
    @State private var lastSnapGuideX: Float? = nil
    @State private var lastSnapGuideY: Float? = nil
    @State private var lastSnapAngle: Int? = nil
    @State private var lastEmittedGuides: CanvasSnapGuides = CanvasSnapGuides()

    private func emitGuidesIfChanged(_ next: CanvasSnapGuides) {
        if next != lastEmittedGuides {
            lastEmittedGuides = next
            onGuidesChanged(next)
        }
    }

    private let snapThreshold: Float = 0.024
    /// Matches desktop `calculator.ts` (`handleMove`): allow full off-canvas positioning
    /// (slide-in/out, edge alignment, tickers) with a ±4× canvas-size runaway guardrail.
    private let maxOffset: Float = 4.0
    private let snapAngles: [Float] = [0, 45, -45, 90, -90, 180, -180]

    private var cW: CGFloat { max(120, canvasSize.width) }
    private var cH: CGFloat { max(160, canvasSize.height) }

    /// Ported from desktop `nativeSnap.ts` (`snapAxis`): snaps element's start edge, center,
    /// and end edge against canvas left/center/right (or top/middle/bottom) for full edge & corner snapping.
    private func snapAxisNorm(centerOffset: Float, halfExtent: Float, targets: [Float]) -> (value: Float, guide: Float?) {
        let pos = centerOffset + 0.5 // convert from [-0.5..0.5] center to [0..1] canvas space
        let candidates: [(val: Float, shift: Float)] = [
            (pos - halfExtent, halfExtent),   // start edge (left / top)
            (pos, 0),                          // center
            (pos + halfExtent, -halfExtent)    // end edge (right / bottom)
        ]
        var bestDist = snapThreshold + 0.0001
        var bestCenter: Float? = nil
        var bestGuide: Float? = nil
        for src in candidates {
            for target in targets {
                let d = abs(src.val - target)
                if d <= snapThreshold && d < bestDist {
                    bestDist = d
                    bestCenter = (target + src.shift) - 0.5
                    bestGuide = target
                }
            }
        }
        return (bestCenter ?? centerOffset, bestGuide)
    }

    private func computeSnappedOffset(rawX: Float, rawY: Float, scale: CGFloat, rotationDeg: Float) -> (x: Float, y: Float, guideX: Float?, guideY: Float?) {
        let clampedX = rawX.isFinite ? max(-maxOffset, min(maxOffset, rawX)) : 0
        let clampedY = rawY.isFinite ? max(-maxOffset, min(maxOffset, rawY)) : 0
        let hw = Float((boxSize.width * scale) / 2.0 / cW)
        let hh = Float((boxSize.height * scale) / 2.0 / cH)
        let rad = abs(rotationDeg * .pi / 180.0)
        let c = cos(rad), s = sin(rad)
        // Rotated AABB half-extents in normalized canvas units so rotated corners snap flush to canvas edges.
        let aabbW = hw * c + hh * s
        let aabbH = hw * s + hh * c
        let xRes = snapAxisNorm(centerOffset: clampedX, halfExtent: aabbW, targets: [0.0, 0.5, 1.0])
        let yRes = snapAxisNorm(centerOffset: clampedY, halfExtent: aabbH, targets: [0.0, 0.5, 1.0])
        return (xRes.value, yRes.value, xRes.guide, yRes.guide)
    }

    private func computeSnappedAngle(_ deg: Float, currentlySnapped: Bool = false) -> (angle: Float, snapped: Int?) {
        var wrapped = deg.truncatingRemainder(dividingBy: 360)
        if wrapped > 180 { wrapped -= 360 }
        if wrapped < -180 { wrapped += 360 }
        let threshold: Float = currentlySnapped ? 7.5 : 5.5
        for target in snapAngles {
            if abs(wrapped - target) < threshold {
                return (target, Int(target))
            }
        }
        return (wrapped, nil)
    }

    /// Computes intent-locked scale & rotation in UNROTATED canvas space from the BR handle
    /// so resizing never wobbles rotation and rotating never pumps scale.
    private func resolveCornerHandle(translationGlobal: CGSize, startScale: CGFloat, startRot: Float) -> (scaleRatio: CGFloat, rotDeg: Double, mode: HandleLockMode) {
        let start = handleStartVec ?? {
            let bx = max(24, boxSize.width / 2)
            let by = max(24, boxSize.height / 2)
            let r = CGFloat(startRot) * .pi / 180.0
            let c = cos(r), s = sin(r)
            return CGSize(width: (bx * c - by * s) * startScale, height: (bx * s + by * c) * startScale)
        }()
        let startDist = max(20, hypot(start.width, start.height))
        let ux = start.width / startDist
        let uy = start.height / startDist
        let tx = -uy
        let ty = ux

        let moveDist = hypot(translationGlobal.width, translationGlobal.height)
        var nextMode = handleLock
        if nextMode == .undecided && moveDist >= 8 {
            let radComp = abs(translationGlobal.width * ux + translationGlobal.height * uy)
            let tanComp = abs(translationGlobal.width * tx + translationGlobal.height * ty)
            // Strict intent lock: radial diagonal -> resizeOnly; tangential arc -> rotateOnly
            nextMode = (tanComp > radComp * 1.15) ? .rotateOnly : .resizeOnly
        }

        let curW = start.width + translationGlobal.width
        let curH = start.height + translationGlobal.height
        let curDist = max(14, hypot(curW, curH))
        let rawRatio = curDist / startDist

        let startAng = atan2(start.height, start.width)
        let curAng = atan2(curH, curW)
        var rawDeg = Double((curAng - startAng) * 180 / .pi)
        if rawDeg > 180 { rawDeg -= 360 }
        if rawDeg < -180 { rawDeg += 360 }

        switch nextMode {
        case .resizeOnly:
            return (rawRatio, 0, .resizeOnly)
        case .rotateOnly:
            return (1.0, rawDeg, .rotateOnly)
        case .undecided:
            return (1.0, 0, .undecided)
        }
    }

    var body: some View {
        let rawX = clip.offsetX + Float(dragDelta.width / cW)
        let rawY = clip.offsetY + Float(dragDelta.height / cH)
        let liveScale = max(0.35, min(2.8, CGFloat(clip.scale) * pinchScale * handleScale))
        let rawAngle = Float(Double(clip.rotationDeg) + twistDeg + handleRotDeg)
        let snapAng = computeSnappedAngle(rawAngle)
        let snapPos = computeSnappedOffset(rawX: rawX, rawY: rawY, scale: liveScale, rotationDeg: snapAng.angle)
        let pad: CGFloat = isSelected ? 10 : 0
        let boxW = max(32, boxSize.width * liveScale + pad)
        let boxH = max(24, boxSize.height * liveScale + pad)

        ZStack {
            // Invisible hit plane ensures `isChromeOnly` elements stay 100% tappable & draggable even though painted pixels are clipped in Layer 1.
            Color.white.opacity(0.001)
            content()
                .background(
                    GeometryReader { g in
                        Color.clear
                            .onAppear { if g.size.width > 8 { boxSize = g.size } }
                            .onChange(of: g.size) { _, next in if next.width > 8 { boxSize = next } }
                    }
                )
                .scaleEffect(liveScale)
                .opacity(isChromeOnly ? 0 : 1)
                .allowsHitTesting(false)
        }
        .frame(width: boxW, height: boxH)
        .contentShape(Rectangle())
        .overlay(
            Rectangle()
                .stroke(isSelected ? Color.white.opacity(0.92) : .clear, lineWidth: 1)
                .shadow(color: isSelected ? .black.opacity(0.45) : .clear, radius: 2, y: 1)
        )
            // TL: Delete / Remove
            .overlay(alignment: .topLeading) {
                if isSelected {
                    vertexButton(icon: .close, bg: Color.white, fg: Color(hex: 0x0B0E12)) {
                        onDelete()
                    }
                }
            }
            // TR: Edit text (only for text/template elements)
            .overlay(alignment: .topTrailing) {
                if isSelected, let onEdit = onEdit {
                    vertexButton(icon: .edit, bg: Color.white, fg: Color(hex: 0x0B0E12)) {
                        onEdit()
                    }
                }
            }
            // BL: Duplicate
            .overlay(alignment: .bottomLeading) {
                if isSelected {
                    vertexButton(icon: .duplicate, bg: Color.white, fg: Color(hex: 0x0B0E12)) {
                        onDuplicate()
                    }
                }
            }
            // BR: Combined Resize + Rotate handle (CapCut pattern)
            .overlay(alignment: .bottomTrailing) {
                if isSelected {
                    ZStack {
                        Circle().fill(Color.clear).frame(width: 38, height: 38)
                        ClypraIcon(name: .fullscreen, size: 10.5)
                            .foregroundColor(Color(hex: 0x0B0E12))
                            .frame(width: 20, height: 20)
                            .background(Color.white)
                            .clipShape(Circle())
                            .overlay(Circle().stroke(Color.black.opacity(0.22), lineWidth: 0.75))
                            .shadow(color: .black.opacity(0.4), radius: 2.5, y: 1)
                    }
                    .contentShape(Circle())
                    .frame(width: 0, height: 0)
                    .highPriorityGesture(
                        DragGesture(minimumDistance: 2, coordinateSpace: .global)
                            .onChanged { val in
                                if handleStartVec == nil {
                                    let bx = max(24, boxSize.width / 2)
                                    let by = max(24, boxSize.height / 2)
                                    let r = CGFloat(clip.rotationDeg) * .pi / 180.0
                                    let c = cos(r), s = sin(r)
                                    let sc = CGFloat(max(0.2, clip.scale))
                                    handleStartVec = CGSize(width: (bx * c - by * s) * sc, height: (bx * s + by * c) * sc)
                                    handleLock = .undecided
                                }
                                let res = resolveCornerHandle(
                                    translationGlobal: val.translation,
                                    startScale: CGFloat(max(0.2, clip.scale)),
                                    startRot: clip.rotationDeg
                                )
                                handleLock = res.mode
                                handleScale = max(0.35 / CGFloat(max(0.2, clip.scale)), min(2.8 / CGFloat(max(0.2, clip.scale)), res.scaleRatio))
                                handleRotDeg = res.rotDeg
                                let s = computeSnappedAngle(Float(Double(clip.rotationDeg) + res.rotDeg), currentlySnapped: lastSnapAngle != nil)
                                if res.mode == .rotateOnly && s.snapped != nil && s.snapped != lastSnapAngle { onSnapHaptic() }
                                lastSnapAngle = (res.mode == .rotateOnly) ? s.snapped : nil
                                let pct = Int((max(0.35, min(2.8, clip.scale * Float(res.scaleRatio))) * 100).rounded())
                                let hud: String? = res.mode == .resizeOnly ? "\(pct)%" : (res.mode == .rotateOnly ? "\(Int(s.angle.rounded()))°" : nil)
                                onLiveTransform?(LiveElementTransform(
                                    offsetX: clip.offsetX,
                                    offsetY: clip.offsetY,
                                    scale: max(0.35, min(2.8, clip.scale * Float(res.scaleRatio))),
                                    rotationDeg: res.mode == .rotateOnly ? s.angle : clip.rotationDeg
                                ))
                                emitGuidesIfChanged(CanvasSnapGuides(isDragging: true, snappedX: false, snappedY: false, angleDegrees: res.mode == .rotateOnly ? s.angle : nil, hudLabel: hud))
                            }
                            .onEnded { val in
                                let res = resolveCornerHandle(
                                    translationGlobal: val.translation,
                                    startScale: CGFloat(max(0.2, clip.scale)),
                                    startRot: clip.rotationDeg
                                )
                                let finalScale = max(0.35, min(2.8, clip.scale * Float(res.scaleRatio)))
                                let finalAng = res.mode == .rotateOnly
                                    ? computeSnappedAngle(Float(Double(clip.rotationDeg) + res.rotDeg), currentlySnapped: lastSnapAngle != nil).angle
                                    : clip.rotationDeg
                                handleStartVec = nil
                                handleLock = .undecided
                                handleScale = 1.0
                                handleRotDeg = 0
                                lastSnapAngle = nil
                                onLiveTransform?(nil)
                                emitGuidesIfChanged(CanvasSnapGuides())
                                onCommitTransform(clip.offsetX, clip.offsetY, finalScale, finalAng)
                            }
                    )
                }
            }
            .rotationEffect(.degrees(Double(snapAng.angle)))
            .opacity(isChromeOnly ? 1.0 : Double(clip.opacity))
            .offset(
                x: CGFloat((dragDelta == .zero ? clip.offsetX : snapPos.x) * Float(cW)),
                y: CGFloat((dragDelta == .zero ? clip.offsetY : snapPos.y) * Float(cH))
            )
            .onTapGesture {
                if isSelected, let onEdit = onEdit {
                    onEdit()
                } else {
                    onSelect()
                }
            }
            .gesture(
                DragGesture(minimumDistance: 1, coordinateSpace: .global)
                    .onChanged { val in
                        if !isSelected { onSelect() }
                        dragDelta = val.translation
                        let s = computeSnappedOffset(
                            rawX: clip.offsetX + Float(val.translation.width / cW),
                            rawY: clip.offsetY + Float(val.translation.height / cH),
                            scale: CGFloat(max(0.35, min(2.8, clip.scale))),
                            rotationDeg: clip.rotationDeg
                        )
                        if (s.guideX != nil && s.guideX != lastSnapGuideX) || (s.guideY != nil && s.guideY != lastSnapGuideY) {
                            onSnapHaptic()
                        }
                        lastSnapGuideX = s.guideX
                        lastSnapGuideY = s.guideY
                        onLiveTransform?(LiveElementTransform(offsetX: s.x, offsetY: s.y, scale: clip.scale, rotationDeg: clip.rotationDeg))
                        emitGuidesIfChanged(CanvasSnapGuides(
                            isDragging: true,
                            snappedX: s.guideX != nil,
                            snappedY: s.guideY != nil,
                            snapGuideX: s.guideX,
                            snapGuideY: s.guideY,
                            angleDegrees: nil
                        ))
                    }
                    .onEnded { val in
                        let s = computeSnappedOffset(
                            rawX: clip.offsetX + Float(val.translation.width / cW),
                            rawY: clip.offsetY + Float(val.translation.height / cH),
                            scale: CGFloat(max(0.35, min(2.8, clip.scale))),
                            rotationDeg: clip.rotationDeg
                        )
                        dragDelta = .zero
                        lastSnapGuideX = nil
                        lastSnapGuideY = nil
                        onLiveTransform?(nil)
                        emitGuidesIfChanged(CanvasSnapGuides())
                        onCommitTransform(s.x, s.y, clip.scale, clip.rotationDeg)
                    }
            )
            .simultaneousGesture(
                MagnificationGesture()
                    .onChanged { val in
                        if !isSelected { onSelect() }
                        pinchScale = val
                        onLiveTransform?(LiveElementTransform(offsetX: clip.offsetX, offsetY: clip.offsetY, scale: max(0.35, min(2.8, clip.scale * Float(val))), rotationDeg: clip.rotationDeg))
                        emitGuidesIfChanged(CanvasSnapGuides(isDragging: true))
                    }
                    .onEnded { val in
                        let finalScale = max(0.35, min(2.8, clip.scale * Float(val)))
                        pinchScale = 1.0
                        onLiveTransform?(nil)
                        emitGuidesIfChanged(CanvasSnapGuides())
                        onCommitTransform(clip.offsetX, clip.offsetY, finalScale, clip.rotationDeg)
                    }
            )
            .simultaneousGesture(
                RotationGesture()
                    .onChanged { angle in
                        if !isSelected { onSelect() }
                        twistDeg = angle.degrees
                        let s = computeSnappedAngle(Float(Double(clip.rotationDeg) + angle.degrees))
                        if s.snapped != nil && s.snapped != lastSnapAngle { onSnapHaptic() }
                        lastSnapAngle = s.snapped
                        onLiveTransform?(LiveElementTransform(offsetX: clip.offsetX, offsetY: clip.offsetY, scale: clip.scale, rotationDeg: s.angle))
                        emitGuidesIfChanged(CanvasSnapGuides(isDragging: true, snappedX: false, snappedY: false, angleDegrees: s.angle))
                    }
                    .onEnded { angle in
                        let finalAng = computeSnappedAngle(Float(Double(clip.rotationDeg) + angle.degrees)).angle
                        twistDeg = 0
                        lastSnapAngle = nil
                        onLiveTransform?(nil)
                        emitGuidesIfChanged(CanvasSnapGuides())
                        onCommitTransform(clip.offsetX, clip.offsetY, clip.scale, finalAng)
                    }
            )
            .zIndex(isSelected ? 40 : 10)
            .onChange(of: clip.id) { _, _ in
                dragDelta = .zero
                pinchScale = 1.0
                twistDeg = 0.0
                handleScale = 1.0
                handleRotDeg = 0.0
                handleStartVec = nil
                handleLock = .undecided
                lastSnapGuideX = nil
                lastSnapGuideY = nil
                lastSnapAngle = nil
            }
            .onDisappear {
                dragDelta = .zero
                pinchScale = 1.0
                twistDeg = 0.0
                handleScale = 1.0
                handleRotDeg = 0.0
                handleStartVec = nil
                handleLock = .undecided
                onLiveTransform?(nil)
                emitGuidesIfChanged(CanvasSnapGuides())
            }
    }

    private func vertexButton(
        icon: ClypraIconName,
        bg: Color,
        fg: Color,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            ZStack {
                Circle().fill(Color.clear).frame(width: 36, height: 36)
                ClypraIcon(name: icon, size: 10)
                    .foregroundColor(fg)
                    .frame(width: 20, height: 20)
                    .background(bg)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(Color.black.opacity(0.22), lineWidth: 0.75))
                    .shadow(color: .black.opacity(0.4), radius: 2.5, y: 1)
            }
        }
        .buttonStyle(.plain)
        .frame(width: 0, height: 0)
    }
}
