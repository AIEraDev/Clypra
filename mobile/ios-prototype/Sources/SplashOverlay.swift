import SwiftUI

/// Option A — Cinema Frame Splice Launch Splash (iOS SwiftUI parity):
/// - GPU-accelerated drifting dual-lobe cyan aurora backdrop
/// - Two tilted overlapping video frames spring-snap cleanly into Clypra's brand mark
/// - Subtle cyan lock pulse + haptic detent, then smooth optical zoom & fade into Home v3
struct CinemaFrameSpliceSplash: View {
    @ObservedObject var store: PrototypeStore
    @State private var visible = true
    @State private var spliceProgress: CGFloat = 0
    @State private var lockPulse: CGFloat = 0
    @State private var exitProgress: CGFloat = 0
    @State private var auroraPhase: Double = 0

    var body: some View {
        ZStack {
            if visible {
                splashContent
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(visible && exitProgress < 0.1)
        .task(id: store.splashReplayTrigger) {
            await playChoreography()
        }
    }

    private var splashContent: some View {
            ZStack {
                // Deep obsidian base + drifting dual-lobe cyan aurora
                Color(hex: 0x070A0E).ignoresSafeArea()
                GeometryReader { geo in
                    let w = geo.size.width
                    let h = geo.size.height
                    let c1 = CGPoint(
                        x: w * (0.5 + 0.16 * sin(auroraPhase * 1.15)),
                        y: h * (0.46 + 0.10 * cos(auroraPhase * 0.85))
                    )
                    let c2 = CGPoint(
                        x: w * (0.5 - 0.16 * cos(auroraPhase * 0.9)),
                        y: h * (0.54 + 0.10 * sin(auroraPhase * 1.1))
                    )
                    let intensity = (0.65 + 0.35 * Double(spliceProgress) + 0.45 * Double(lockPulse)) * (1 - Double(exitProgress) * 0.35)
                    ZStack {
                        RadialGradient(
                            colors: [Color(hex: 0x5AB8D4).opacity(0.28 * intensity), .clear],
                            center: .center,
                            startRadius: 8,
                            endRadius: max(w, h) * 0.48
                        )
                        .position(c1)
                        RadialGradient(
                            colors: [Color(hex: 0x0E4A62).opacity(0.40 * intensity), .clear],
                            center: .center,
                            startRadius: 8,
                            endRadius: max(w, h) * 0.56
                        )
                        .position(c2)
                    }
                }
                .ignoresSafeArea()

                // Ambient splice-lock cyan flash
                if lockPulse > 0.01 {
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [Color(hex: 0x5AB8D4).opacity(0.32 * Double(lockPulse)), .clear],
                                center: .center,
                                startRadius: 4,
                                endRadius: 96 * (1 + 0.35 * (1 - lockPulse))
                            )
                        )
                        .frame(width: 220, height: 220)
                }

                // Dual overlapping cinema frames snapping cleanly into the Clypra mark
                let spread = (1 - spliceProgress) * 56
                let scale = 0.88 + 0.12 * spliceProgress + 0.18 * exitProgress + 0.03 * lockPulse
                let markAlpha = Double(min(1, spliceProgress * 2.2))
                let strokeCol = Color(hex: 0xEDF2F4).blended(with: Color(hex: 0x86CDE0), fraction: lockPulse * 0.65)

                ZStack {
                    RoundedRectangle(cornerRadius: 4)
                        .fill(Color(hex: 0x0B0E12).opacity(0.86))
                        .overlay(RoundedRectangle(cornerRadius: 4).stroke(strokeCol, lineWidth: 3.2))
                        .frame(width: 54, height: 36)
                        .rotationEffect(.degrees(Double(-8 - (1 - spliceProgress) * 14)))
                        .offset(x: -19 - spread, y: -4)

                    RoundedRectangle(cornerRadius: 4)
                        .fill(Color(hex: 0x0B0E12).opacity(0.94))
                        .overlay(RoundedRectangle(cornerRadius: 4).stroke(strokeCol, lineWidth: 3.2))
                        .frame(width: 54, height: 36)
                        .rotationEffect(.degrees(Double(6.5 + (1 - spliceProgress) * 14)))
                        .offset(x: 19 + spread, y: 4)
                }
                .scaleEffect(scale)
                .opacity(markAlpha)
            }
            .opacity(Double(max(0, 1 - exitProgress)))
            .ignoresSafeArea()
    }

    @MainActor
    private func playChoreography() async {
        if store.skipInitialSplash && store.splashReplayTrigger == 0 {
            visible = false
            return
        }
        visible = true
        spliceProgress = 0
        lockPulse = 0
        exitProgress = 0
        auroraPhase = 0

        if store.scenario.reduceMotion {
            spliceProgress = 1
            try? await Task.sleep(nanoseconds: 220_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.18)) { exitProgress = 1 }
            try? await Task.sleep(nanoseconds: 200_000_000)
            guard !Task.isCancelled else { return }
            visible = false
            return
        }

        withAnimation(.linear(duration: 1.25)) {
            auroraPhase = 4.0
        }
        withAnimation(.spring(response: 0.44, dampingFraction: 0.72)) {
            spliceProgress = 1
        }

        try? await Task.sleep(nanoseconds: 340_000_000)
        guard !Task.isCancelled else { return }
        store.haptic(0)
        withAnimation(.easeOut(duration: 0.11)) { lockPulse = 1 }
        try? await Task.sleep(nanoseconds: 110_000_000)
        guard !Task.isCancelled else { return }
        withAnimation(.easeOut(duration: 0.28)) { lockPulse = 0 }

        try? await Task.sleep(nanoseconds: 220_000_000)
        guard !Task.isCancelled else { return }
        withAnimation(.timingCurve(0.22, 1.0, 0.36, 1.0, duration: 0.42)) {
            exitProgress = 1
        }
        try? await Task.sleep(nanoseconds: 440_000_000)
        guard !Task.isCancelled else { return }
        visible = false
    }
}
