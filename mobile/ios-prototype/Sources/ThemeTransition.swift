import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

enum ThemeTransitionStyle: String, CaseIterable, Identifiable {
    case random
    case radialReveal
    case playheadWipe
    case liquidEclipse
    case horizonSweep
    case lensDissolve

    var id: String { rawValue }

    var shortLabel: String {
        switch self {
        case .random: return "Random"
        case .radialReveal: return "Radial"
        case .playheadWipe: return "Playhead"
        case .liquidEclipse: return "Eclipse"
        case .horizonSweep: return "Horizon"
        case .lensDissolve: return "Lens"
        }
    }

    var displayName: String {
        switch self {
        case .random: return "Random (A/B Pool)"
        case .radialReveal: return "Radial Origin Reveal"
        case .playheadWipe: return "Playhead Curtain Wipe"
        case .liquidEclipse: return "Liquid Eclipse Iris"
        case .horizonSweep: return "Horizon Sweep"
        case .lensDissolve: return "Lens Focus Dissolve"
        }
    }

    var description: String {
        switch self {
        case .random: return "Cycles randomly across all 5 transitions without repeating back-to-back."
        case .radialReveal: return "Telegram/Arc circle bursting out of the toggle button and retracting on return."
        case .playheadWipe: return "Clypra's signature 10° diagonal grade wipe with a glowing cyan playhead edge."
        case .liquidEclipse: return "Soft-feathered radial eclipse wavefront with a luminous cyan-white halo rim."
        case .horizonSweep: return "Twilight wave descending top-to-bottom for dark mode; dawn rising for light mode."
        case .lensDissolve: return "Restrained Apple-style scale + soft optical blur dissolve into the new theme."
        }
    }

    static var concreteStyles: [ThemeTransitionStyle] {
        allCases.filter { $0 != .random }
    }
}

/// Captures the outgoing theme frame directly from the UIWindow, flips darkTheme instantaneously
/// underneath, and animates a touch-pass-through GPU mask across the snapshot.
struct ThemeTransitionHost<Content: View>: View {
    @ObservedObject var store: PrototypeStore
    @ViewBuilder let content: () -> Content

    @State private var snapshotImage: UIImage? = nil
    @State private var activeStyle: ThemeTransitionStyle = .radialReveal
    @State private var activeToDark: Bool = true
    @State private var activeOrigin: CGPoint = CGPoint(x: 340, y: 76)
    @State private var progress: CGFloat = 0

    var body: some View {
        ZStack {
            content()

            if let img = snapshotImage {
                GeometryReader { geo in
                    let size = geo.size
                    let origin = activeOrigin == .zero ? CGPoint(x: size.width * 0.90, y: 76) : activeOrigin
                    let maxR = hypot(max(origin.x, size.width - origin.x), max(origin.y, size.height - origin.y)) * 1.06

                    ZStack {
                        if activeStyle == .lensDissolve {
                            Image(uiImage: img)
                                .resizable()
                                .frame(width: size.width, height: size.height)
                                .scaleEffect(1.0 - 0.055 * progress)
                                .blur(radius: 14 * progress)
                                .opacity(Double(max(0, 1.0 - progress)))
                        } else {
                            Image(uiImage: img)
                                .resizable()
                                .frame(width: size.width, height: size.height)
                                .mask(
                                    TransitionMaskShape(
                                        style: activeStyle,
                                        toDark: activeToDark,
                                        progress: progress,
                                        origin: origin,
                                        maxRadius: maxR
                                    )
                                    .fill(style: FillStyle(eoFill: true))
                                )

                            // Signature glowing cyan playhead edge line
                            if activeStyle == .playheadWipe {
                                let slant = size.height * tan(10.0 * .pi / 180.0)
                                let totalSpan = size.width + slant
                                let leadX = activeToDark ? (-slant + totalSpan * progress) : (size.width - totalSpan * progress)
                                let edgeAlpha = progress < 0.08 ? progress / 0.08 : (progress > 0.90 ? (1 - progress) / 0.10 : 1)
                                Path { path in
                                    path.move(to: CGPoint(x: leadX + slant, y: 0))
                                    path.addLine(to: CGPoint(x: leadX, y: size.height))
                                }
                                .stroke(Color(hex: 0x5AB8D4).opacity(Double(0.28 * edgeAlpha)), lineWidth: 18)
                                Path { path in
                                    path.move(to: CGPoint(x: leadX + slant, y: 0))
                                    path.addLine(to: CGPoint(x: leadX, y: size.height))
                                }
                                .stroke(Color(hex: 0x5AB8D4).opacity(Double(0.95 * edgeAlpha)), lineWidth: 2)
                            }

                            // Luminous eclipse wavefront ring
                            if activeStyle == .liquidEclipse {
                                let r = activeToDark ? (maxR * progress) : (maxR * (1 - progress))
                                let rimAlpha = max(0, (1 - progress) * 0.65 * (progress < 0.08 ? progress / 0.08 : 1))
                                Circle()
                                    .stroke((activeToDark ? Color(hex: 0x5AB8D4) : Color.white).opacity(Double(rimAlpha)), lineWidth: 3)
                                    .frame(width: max(2, r * 2), height: max(2, r * 2))
                                    .position(origin)
                                    .blur(radius: 3)
                            }
                        }
                    }
                    .ignoresSafeArea()
                    .allowsHitTesting(false)
                }
                .ignoresSafeArea()
                .allowsHitTesting(false)
            }
        }
        .onChange(of: store.themeTransitionTrigger) { _, _ in
            runTransition()
        }
    }

    private func runTransition() {
        let targetDark = store.pendingDarkTheme ?? !store.darkTheme
        store.pendingDarkTheme = nil
        guard targetDark != store.darkTheme else { return }

        let resolved: ThemeTransitionStyle
        if store.themeTransitionStyle == .random {
            let candidates = ThemeTransitionStyle.concreteStyles.filter { $0 != store.lastPlayedThemeTransition }
            resolved = candidates.randomElement() ?? .radialReveal
        } else {
            resolved = store.themeTransitionStyle
        }
        store.lastPlayedThemeTransition = resolved
        activeStyle = resolved
        activeToDark = targetDark
        activeOrigin = store.themeTransitionOrigin
        store.haptic(0)

        if store.scenario.reduceMotion {
            store.darkTheme = targetDark
            return
        }

        guard let img = captureKeyWindow() else {
            store.darkTheme = targetDark
            return
        }

        snapshotImage = img
        progress = 0
        store.darkTheme = targetDark

        let duration: Double
        switch resolved {
        case .radialReveal: duration = 0.48
        case .playheadWipe: duration = 0.44
        case .liquidEclipse: duration = 0.54
        case .horizonSweep: duration = 0.50
        case .lensDissolve: duration = 0.38
        case .random: duration = 0.48
        }

        DispatchQueue.main.async {
            withAnimation(.timingCurve(0.22, 1.0, 0.36, 1.0, duration: duration)) {
                progress = 1.0
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + duration + 0.03) {
                snapshotImage = nil
                progress = 0
            }
        }
    }

    private func captureKeyWindow() -> UIImage? {
        #if canImport(UIKit)
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let window = scene.windows.first(where: { $0.isKeyWindow }) ?? scene.windows.first else {
            return nil
        }
        let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
        return renderer.image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
        }
        #else
        return nil
        #endif
    }
}

private struct TransitionMaskShape: Shape {
    let style: ThemeTransitionStyle
    let toDark: Bool
    var progress: CGFloat
    let origin: CGPoint
    let maxRadius: CGFloat

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let w = rect.width
        let h = rect.height
        let p = max(0, min(1, progress))

        switch style {
        case .radialReveal, .liquidEclipse:
            if toDark {
                // Punch growing circle OUT of old light snapshot
                let r = maxRadius * p
                path.addRect(rect)
                path.addEllipse(in: CGRect(x: origin.x - r, y: origin.y - r, width: r * 2, height: r * 2))
            } else {
                // Shrink dark snapshot back INTO toggle button
                let r = max(0.5, maxRadius * (1 - p))
                path.addEllipse(in: CGRect(x: origin.x - r, y: origin.y - r, width: r * 2, height: r * 2))
            }

        case .playheadWipe:
            let slant = h * tan(10.0 * .pi / 180.0)
            let span = w + slant
            let leadX = toDark ? (-slant + span * p) : (w - span * p)
            path.addRect(rect)
            var cut = Path()
            if toDark {
                cut.move(to: CGPoint(x: -slant - 20, y: 0))
                cut.addLine(to: CGPoint(x: leadX + slant, y: 0))
                cut.addLine(to: CGPoint(x: leadX, y: h))
                cut.addLine(to: CGPoint(x: -slant - 20, y: h))
                cut.closeSubpath()
            } else {
                cut.move(to: CGPoint(x: leadX + slant, y: 0))
                cut.addLine(to: CGPoint(x: w + slant + 20, y: 0))
                cut.addLine(to: CGPoint(x: w + slant + 20, y: h))
                cut.addLine(to: CGPoint(x: leadX, y: h))
                cut.closeSubpath()
            }
            path.addPath(cut)

        case .horizonSweep:
            if toDark {
                let y = h * p
                path.addRect(CGRect(x: 0, y: y, width: w, height: max(0, h - y)))
            } else {
                let remaining = max(0, h * (1 - p))
                path.addRect(CGRect(x: 0, y: 0, width: w, height: remaining))
            }

        case .lensDissolve, .random:
            path.addRect(rect)
        }
        return path
    }
}

/// Circular glass header button with sun <-> moon morph rotation and exact origin tracking.
struct AnimatedThemeToggleButton: View {
    let darkTheme: Bool
    let bg: Color
    let tint: Color
    let onToggleFrom: (CGPoint) -> Void

    @State private var centerInGlobal: CGPoint = .zero

    var body: some View {
        Button {
            onToggleFrom(centerInGlobal)
        } label: {
            ClypraIcon(name: darkTheme ? .themeLight : .themeDark, size: 18)
                .foregroundColor(tint)
                .rotationEffect(.degrees(darkTheme ? 0 : 180))
                .animation(.timingCurve(0.22, 1, 0.36, 1, duration: 0.42), value: darkTheme)
                .frame(width: 36, height: 36)
                .background(bg)
                .clipShape(Circle())
        }
        .background(
            GeometryReader { geo in
                Color.clear
                    .onAppear {
                        let f = geo.frame(in: .global)
                        centerInGlobal = CGPoint(x: f.midX, y: f.midY)
                    }
                    .onChange(of: geo.frame(in: .global)) { _, f in
                        centerInGlobal = CGPoint(x: f.midX, y: f.midY)
                    }
            }
        )
        .accessibilityLabel("Toggle theme")
    }
}
