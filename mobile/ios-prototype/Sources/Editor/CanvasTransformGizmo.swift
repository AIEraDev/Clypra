import SwiftUI

/// Live magnetic snap & safe-zone state emitted during an active canvas gesture.
/// Ported from desktop `nativeEditorOverlay.ts` (`resolveSnapGuidePositions`).
struct CanvasSnapGuides: Equatable {
    var isDragging: Bool = false
    var snappedX: Bool = false
    var snappedY: Bool = false
    var angleDegrees: Float? = nil
}

/// Overlay drawn on the preview canvas only while an element is actively being
/// moved, resized, or rotated (dashed 86% safe margin, desktop-parity white snap lines, angle pill).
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

                    // Desktop-parity center X vertical snap line
                    if guides.snappedX {
                        Rectangle()
                            .fill(Color.white)
                            .frame(width: 1, height: h)
                            .shadow(color: Color.white.opacity(0.85), radius: 4)
                            .position(x: w / 2, y: h / 2)
                    }

                    // Desktop-parity center Y horizontal snap line
                    if guides.snappedY {
                        Rectangle()
                            .fill(Color.white)
                            .frame(width: w, height: 1)
                            .shadow(color: Color.white.opacity(0.85), radius: 4)
                            .position(x: w / 2, y: h / 2)
                    }

                    // Floating live angle badge shown ONLY while actively rotating
                    if let deg = guides.angleDegrees {
                        Text("\(Int(deg.rounded()))°")
                            .font(ClypraFont.mono(10.5))
                            .fontWeight(.bold)
                            .foregroundColor(Color(hex: 0x08121A))
                            .padding(.horizontal, 8)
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

/// Shared direct-manipulation transform gizmo mirroring Clypra Desktop (`NativeInteractionOverlay.tsx`):
/// - Clean 1pt white selection border
/// - 4 white circular corner resize dots (NW, NE, SW, SE) centered dead-on each vertex
/// - 1 bottom-center rotate handle connected by a thin vertical stem
/// - 1-finger drag to move + 2-finger pinch/rotate + magnetic snap + undo coalescing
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
    private let dotDiameter: CGFloat = 11
    private let rotateStemHeight: CGFloat = 18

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
                Rectangle()
                    .stroke(isSelected ? Color.white.opacity(0.92) : .clear, lineWidth: 1)
                    .shadow(color: isSelected ? .black.opacity(0.45) : .clear, radius: 2, y: 1)
            )
            // 4 Desktop-parity white corner resize dots centered dead-on each vertex
            .overlay(alignment: .topLeading) { if isSelected { cornerResizeHandle(signX: -1, signY: -1) } }
            .overlay(alignment: .topTrailing) { if isSelected { cornerResizeHandle(signX: 1, signY: -1) } }
            .overlay(alignment: .bottomLeading) { if isSelected { cornerResizeHandle(signX: -1, signY: 1) } }
            .overlay(alignment: .bottomTrailing) { if isSelected { cornerResizeHandle(signX: 1, signY: 1) } }
            // Dedicated Rotate Handle anchored at ZERO-SIZE bottom vertex
            // so the stem begins cleanly ON the outer bottom border line (zero overlap inside).
            .overlay(alignment: .bottom) {
                if isSelected {
                    VStack(spacing: 0) {
                        Rectangle()
                            .fill(Color.white.opacity(0.9))
                            .frame(width: 1, height: rotateStemHeight)
                        ZStack {
                            Circle().fill(Color.clear).frame(width: 38, height: 38)
                            Image(systemName: "arrow.trianglehead.2.clockwise")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundColor(Color(hex: 0x0B0E12))
                                .frame(width: 24, height: 24)
                                .background(Color.white)
                                .clipShape(Circle())
                                .overlay(Circle().stroke(Color.black.opacity(0.2), lineWidth: 0.75))
                                .shadow(color: .black.opacity(0.42), radius: 3, y: 1.5)
                        }
                        .contentShape(Circle())
                        .padding(.top, -7)
                    }
                    .frame(width: 0, height: 0, alignment: .top)
                    .gesture(
                        DragGesture(minimumDistance: 1)
                            .onChanged { val in
                                // Dragging horizontally right under the box rotates clockwise naturally
                                let deg = Double(-val.translation.width * 0.95)
                                handleRotDeg = deg
                                let s = computeSnappedAngle(Float(Double(clip.rotationDeg) + deg))
                                if s.snapped != nil && s.snapped != lastSnapAngle { onSnapHaptic() }
                                lastSnapAngle = s.snapped
                                onGuidesChanged(CanvasSnapGuides(isDragging: true, snappedX: false, snappedY: false, angleDegrees: s.angle))
                            }
                            .onEnded { val in
                                let deg = Double(-val.translation.width * 0.95)
                                let finalAng = computeSnappedAngle(Float(Double(clip.rotationDeg) + deg)).angle
                                handleRotDeg = 0
                                lastSnapAngle = nil
                                onGuidesChanged(CanvasSnapGuides())
                                onCommitTransform(clip.offsetX, clip.offsetY, clip.scale, finalAng)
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

    private func cornerResizeHandle(signX: CGFloat, signY: CGFloat) -> some View {
        // 32×32 invisible hit target centered right on the corner vertex
        ZStack {
            Circle().fill(Color.clear).frame(width: 32, height: 32)
            Circle()
                .fill(Color.white)
                .frame(width: dotDiameter, height: dotDiameter)
                .overlay(Circle().stroke(Color.black.opacity(0.28), lineWidth: 0.8))
                .shadow(color: .black.opacity(0.38), radius: 2.5, y: 1)
        }
        .contentShape(Circle())
        .frame(width: 0, height: 0)
        .gesture(
            DragGesture(minimumDistance: 1)
                .onChanged { val in
                    let outward = (val.translation.width * signX + val.translation.height * signY) * 0.0085
                    handleScale = max(0.35 / CGFloat(max(0.2, clip.scale)), 1.0 + outward)
                    onGuidesChanged(CanvasSnapGuides(isDragging: true))
                }
                .onEnded { val in
                    let outward = (val.translation.width * signX + val.translation.height * signY) * 0.0085
                    let finalScale = max(0.35, min(2.8, clip.scale * Float(max(0.2, 1.0 + outward))))
                    handleScale = 1.0
                    onGuidesChanged(CanvasSnapGuides())
                    onCommitTransform(clip.offsetX, clip.offsetY, finalScale, clip.rotationDeg)
                }
        )
    }
}
