import SwiftUI

/// Live magnetic snap & safe-zone state emitted during an active canvas gesture.
/// Ported conceptually from desktop `nativeEditorOverlay.ts` (`resolveSnapGuidePositions`).
struct CanvasSnapGuides: Equatable {
    var isDragging: Bool = false
    var snappedX: Bool = false
    var snappedY: Bool = false
    var angleDegrees: Float? = nil
}

/// Overlay drawn on the preview canvas only while an element is actively being
/// moved, resized, or rotated (86% safe margin, center X/Y laser lines, angle pill).
struct CanvasSnapGuideOverlay: View {
    let guides: CanvasSnapGuides
    let accent: Color

    var body: some View {
        if guides.isDragging {
            GeometryReader { geo in
                let w = geo.size.width
                let h = geo.size.height
                ZStack {
                    // 86% width / Reels-TikTok vertical safe-zone guide
                    Rectangle()
                        .strokeBorder(
                            Color.white.opacity(0.22),
                            style: StrokeStyle(lineWidth: 0.75, dash: [4, 4])
                        )
                        .frame(width: w * 0.86, height: h * 0.72)
                        .position(x: w / 2, y: h * 0.46)

                    // Center X vertical laser guide
                    if guides.snappedX {
                        Rectangle()
                            .fill(accent)
                            .frame(width: 1.5, height: h)
                            .shadow(color: accent.opacity(0.9), radius: 5)
                            .position(x: w / 2, y: h / 2)
                    }

                    // Center Y horizontal laser guide
                    if guides.snappedY {
                        Rectangle()
                            .fill(accent)
                            .frame(width: w, height: 1.5)
                            .shadow(color: accent.opacity(0.9), radius: 5)
                            .position(x: w / 2, y: h / 2)
                    }

                    // Floating live angle badge when rotating
                    if let deg = guides.angleDegrees {
                        Text("\(Int(deg.rounded()))°")
                            .font(ClypraFont.mono(10.5))
                            .fontWeight(.bold)
                            .foregroundColor(Color(hex: 0x08121A))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(accent)
                            .clipShape(Capsule())
                            .position(x: w / 2, y: max(18, h * 0.08))
                    }
                }
            }
            .allowsHitTesting(false)
            .transition(.opacity)
        }
    }
}

/// Shared direct-manipulation transform gizmo for Text, Templates, Stickers & PIP overlays.
/// Supports 1-finger move, 2-finger pinch + rotate, corner resize (⤢), rotate (↻),
/// delete (✕), duplicate (⧉), magnetic center/angle snapping, and undo coalescing.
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
    @ViewBuilder let content: () -> Content

    @State private var dragDelta: CGSize = .zero
    @State private var pinchScale: CGFloat = 1.0
    @State private var twistDeg: Double = 0.0
    @State private var handleScale: CGFloat = 1.0
    @State private var handleRotDeg: Double = 0.0
    @State private var lastSnapX: Bool = false
    @State private var lastSnapY: Bool = false
    @State private var lastSnapAngle: Int? = nil

    private let snapCenterThreshold: Float = 0.038
    private let snapAngles: [Float] = [0, 45, -45, 90, -90, 180, -180]

    private var cW: CGFloat { max(120, canvasSize.width) }
    private var cH: CGFloat { max(160, canvasSize.height) }

    private func computeSnappedOffset(rawX: Float, rawY: Float) -> (x: Float, y: Float, sx: Bool, sy: Bool) {
        let clampedX = max(-0.48, min(0.48, rawX))
        let clampedY = max(-0.48, min(0.48, rawY))
        let sx = abs(clampedX) < snapCenterThreshold
        let sy = abs(clampedY) < snapCenterThreshold
        return (sx ? 0 : clampedX, sy ? 0 : clampedY, sx, sy)
    }

    private func computeSnappedAngle(_ deg: Float) -> (angle: Float, snapped: Int?) {
        var wrapped = deg.truncatingRemainder(dividingBy: 360)
        if wrapped > 180 { wrapped -= 360 }
        if wrapped < -180 { wrapped += 360 }
        for target in snapAngles {
            if abs(wrapped - target) < 5.0 {
                return (target, Int(target))
            }
        }
        return (wrapped, nil)
    }

    var body: some View {
        let rawX = clip.offsetX + Float(dragDelta.width / cW)
        let rawY = clip.offsetY + Float(dragDelta.height / cH)
        let snapPos = computeSnappedOffset(rawX: rawX, rawY: rawY)
        let liveScale = max(0.35, min(2.8, CGFloat(clip.scale) * pinchScale * handleScale))
        let rawAngle = Float(Double(clip.rotationDeg) + twistDeg + handleRotDeg)
        let snapAng = computeSnappedAngle(rawAngle)

        content()
            .scaleEffect(liveScale)
            .padding(isSelected ? 4 : 0)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(isSelected ? accent : .clear, lineWidth: 1.5)
            )
            .overlay(alignment: .topLeading) {
                if isSelected {
                    cornerBadge(systemIcon: "xmark", bg: Color(hex: 0x0F172A), fg: .white, border: .white.opacity(0.65)) {
                        onDelete()
                    }
                    .offset(x: -16, y: -16)
                }
            }
            .overlay(alignment: .bottomLeading) {
                if isSelected {
                    cornerBadge(systemIcon: "plus.square.on.square", bg: Color(hex: 0x0F172A), fg: .white, border: .white.opacity(0.65)) {
                        onDuplicate()
                    }
                    .offset(x: -16, y: 16)
                }
            }
            .overlay(alignment: .topTrailing) {
                if isSelected {
                    ZStack {
                        Circle().fill(Color.clear).frame(width: 36, height: 36)
                        Image(systemName: "arrow.trianglehead.2.clockwise")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundColor(accent)
                            .frame(width: 22, height: 22)
                            .background(Color(hex: 0x0F172A))
                            .clipShape(Circle())
                            .overlay(Circle().stroke(accent, lineWidth: 1.25))
                            .shadow(color: .black.opacity(0.45), radius: 3, y: 1)
                    }
                    .contentShape(Circle())
                    .offset(x: 16, y: -16)
                    .gesture(
                        DragGesture(minimumDistance: 1)
                            .onChanged { val in
                                // Horizontal/vertical drag delta around handle rotates smoothly
                                let deg = Double(val.translation.width * 0.9 - val.translation.height * 0.45)
                                handleRotDeg = deg
                                let s = computeSnappedAngle(Float(Double(clip.rotationDeg) + deg))
                                if s.snapped != nil && s.snapped != lastSnapAngle { onSnapHaptic() }
                                lastSnapAngle = s.snapped
                                onGuidesChanged(CanvasSnapGuides(isDragging: true, snappedX: false, snappedY: false, angleDegrees: s.angle))
                            }
                            .onEnded { val in
                                let deg = Double(val.translation.width * 0.9 - val.translation.height * 0.45)
                                let finalAng = computeSnappedAngle(Float(Double(clip.rotationDeg) + deg)).angle
                                handleRotDeg = 0
                                lastSnapAngle = nil
                                onGuidesChanged(CanvasSnapGuides())
                                onCommitTransform(clip.offsetX, clip.offsetY, clip.scale, finalAng)
                            }
                    )
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if isSelected {
                    ZStack {
                        Circle().fill(Color.clear).frame(width: 36, height: 36)
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundColor(Color(hex: 0x08121A))
                            .frame(width: 22, height: 22)
                            .background(accent)
                            .clipShape(Circle())
                            .shadow(color: .black.opacity(0.45), radius: 3, y: 1)
                    }
                    .contentShape(Circle())
                    .offset(x: 16, y: 16)
                    .gesture(
                        DragGesture(minimumDistance: 1)
                            .onChanged { val in
                                let delta = (val.translation.width + val.translation.height) * 0.0085
                                handleScale = max(0.35 / CGFloat(max(0.2, clip.scale)), 1.0 + delta)
                                onGuidesChanged(CanvasSnapGuides(isDragging: true, snappedX: false, snappedY: false, angleDegrees: nil))
                            }
                            .onEnded { val in
                                let delta = (val.translation.width + val.translation.height) * 0.0085
                                let finalScale = max(0.35, min(2.8, clip.scale * Float(max(0.2, 1.0 + delta))))
                                handleScale = 1.0
                                onGuidesChanged(CanvasSnapGuides())
                                onCommitTransform(clip.offsetX, clip.offsetY, finalScale, clip.rotationDeg)
                            }
                    )
                }
            }
            .rotationEffect(.degrees(Double(snapAng.angle)))
            .opacity(Double(clip.opacity))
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
                DragGesture(minimumDistance: 3)
                    .onChanged { val in
                        if !isSelected { onSelect() }
                        dragDelta = val.translation
                        let s = computeSnappedOffset(
                            rawX: clip.offsetX + Float(val.translation.width / cW),
                            rawY: clip.offsetY + Float(val.translation.height / cH)
                        )
                        if (s.sx && !lastSnapX) || (s.sy && !lastSnapY) { onSnapHaptic() }
                        lastSnapX = s.sx
                        lastSnapY = s.sy
                        onGuidesChanged(CanvasSnapGuides(isDragging: true, snappedX: s.sx, snappedY: s.sy, angleDegrees: nil))
                    }
                    .onEnded { val in
                        let s = computeSnappedOffset(
                            rawX: clip.offsetX + Float(val.translation.width / cW),
                            rawY: clip.offsetY + Float(val.translation.height / cH)
                        )
                        dragDelta = .zero
                        lastSnapX = false
                        lastSnapY = false
                        onGuidesChanged(CanvasSnapGuides())
                        onCommitTransform(s.x, s.y, clip.scale, clip.rotationDeg)
                    }
            )
            .simultaneousGesture(
                MagnificationGesture()
                    .onChanged { val in
                        if !isSelected { onSelect() }
                        pinchScale = val
                        onGuidesChanged(CanvasSnapGuides(isDragging: true, snappedX: false, snappedY: false, angleDegrees: nil))
                    }
                    .onEnded { val in
                        let finalScale = max(0.35, min(2.8, clip.scale * Float(val)))
                        pinchScale = 1.0
                        onGuidesChanged(CanvasSnapGuides())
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
                        onGuidesChanged(CanvasSnapGuides(isDragging: true, snappedX: false, snappedY: false, angleDegrees: s.angle))
                    }
                    .onEnded { angle in
                        let finalAng = computeSnappedAngle(Float(Double(clip.rotationDeg) + angle.degrees)).angle
                        twistDeg = 0
                        lastSnapAngle = nil
                        onGuidesChanged(CanvasSnapGuides())
                        onCommitTransform(clip.offsetX, clip.offsetY, clip.scale, finalAng)
                    }
            )
            .zIndex(isSelected ? 40 : 10)
    }

    private func cornerBadge(
        systemIcon: String,
        bg: Color,
        fg: Color,
        border: Color,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            ZStack {
                Circle().fill(Color.clear).frame(width: 34, height: 34)
                Image(systemName: systemIcon)
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundColor(fg)
                    .frame(width: 21, height: 21)
                    .background(bg)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(border, lineWidth: 1))
                    .shadow(color: .black.opacity(0.45), radius: 3, y: 1)
            }
        }
        .buttonStyle(.plain)
    }
}
