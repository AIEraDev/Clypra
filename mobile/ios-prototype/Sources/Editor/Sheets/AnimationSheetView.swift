import SwiftUI

/// Flagship Text & Media Animation sheet (`In` | `Out` | `Loop`) powered by
/// `ClipAnimationCatalog` (real Cloudflare Worker API + offline built-in presets).
/// Mirrors Desktop `MotionPresetSection` / `MediaAnimationSection`.
struct AnimationSheetView: View {
    @ObservedObject var store: PrototypeStore
    @ObservedObject private var catalog = ClipAnimationCatalog.shared
    @State private var phase: String = "in" // "in" | "out" | "loop"
    @State private var previewTick: Double = 0.0

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let hairline = isDark ? Color.white.opacity(0.07) : p.borderDefault

        if let clip = store.selectedClip {
            let isMedia = clip.kind == .video || clip.kind == .image
            let presets = catalog.presets(isMedia: isMedia, phase: phase)
            let selectedId: String? = {
                switch phase {
                case "in": return clip.animInId
                case "out": return clip.animOutId
                default: return clip.animLoopId
                }
            }()
            let activePreset = catalog.preset(id: selectedId)
            let inOutDur = Double(phase == "out" ? (clip.animOutDuration ?? 0.5) : (clip.animInDuration ?? 0.55))
            let loopSpeed = Double(clip.animLoopSpeed ?? 1.0)
            let label = clip.kind == .text || clip.kind == .caption
                ? (clip.textContent.isEmpty ? clip.name : clip.textContent)
                : clip.name

            VStack(alignment: .leading, spacing: 12) {
                Capsule()
                    .fill(p.textMuted.opacity(0.38))
                    .frame(width: 36, height: 4)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 10)

                // Header
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            Text(isMedia ? "Clip Animation" : "Text Animation")
                                .font(ClypraFont.sans(18, weight: .bold))
                                .tracking(-0.3)
                                .foregroundColor(p.textPrimary)
                            Text(catalog.hasSyncedApi ? "Live API" : "Built-in")
                                .font(ClypraFont.sans(10, weight: .bold))
                                .foregroundColor(catalog.hasSyncedApi ? p.success : p.textMuted)
                                .padding(.horizontal, 7).padding(.vertical, 2.5)
                                .background((catalog.hasSyncedApi ? p.success : p.textMuted).opacity(0.14))
                                .clipShape(Capsule())
                        }
                        Text(label)
                            .font(ClypraFont.sans(11.5))
                            .foregroundColor(p.textMuted)
                            .lineLimit(1)
                    }
                    Spacer()
                    Button { store.activeSheet = nil } label: {
                        ClypraIcon(name: .close, size: 14)
                            .foregroundColor(p.textPrimary)
                            .frame(width: 32, height: 32)
                            .background(glassBg)
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                }

                // Live Animated Preview Stage
                TimelineView(.periodic(from: .now, by: 0.033)) { ctx in
                    let period = max(0.8, (activePreset?.defaultDuration ?? 0.6) + 0.5)
                    let t = ctx.date.timeIntervalSinceReferenceDate
                    let prog = (t.truncatingRemainder(dividingBy: period)) / period
                    let sample: ClipMotionSample = {
                        guard let pr = activePreset else { return .identity }
                        var fake = clip
                        fake.startTimeSec = 0
                        fake.durationSec = phase == "loop" ? 4.0 : max(0.2, inOutDur)
                        let evalSec = phase == "loop"
                            ? t.truncatingRemainder(dividingBy: max(0.3, pr.defaultDuration / max(0.25, loopSpeed)))
                            : (phase == "out" ? fake.durationSec * prog : fake.durationSec * prog)
                        return catalog.evaluate(clip: fake, playheadSec: evalSec)
                    }()

                    ZStack {
                        RoundedRectangle(cornerRadius: 14)
                            .fill(isDark ? Color(hex: 0x0A0D12) : Color(hex: 0x1E2530))
                        VStack {
                            HStack {
                                Text("LIVE PREVIEW · \(phase.uppercased())")
                                    .font(ClypraFont.mono(9.5, weight: .bold))
                                    .foregroundColor(.white.opacity(0.55))
                                Spacer()
                                if let pr = activePreset {
                                    Text(pr.name)
                                        .font(ClypraFont.sans(10.5, weight: .bold))
                                        .foregroundColor(p.accentPrimary)
                                        .padding(.horizontal, 8).padding(.vertical, 2.5)
                                        .background(p.accentPrimary.opacity(0.18))
                                        .clipShape(Capsule())
                                }
                            }
                            Spacer()
                        }
                        .padding(10)

                        Text(isMedia ? "CLIP" : String(label.prefix(24)))
                            .font(ClypraFont.sans(isMedia ? 16 : 20, weight: .bold))
                            .foregroundColor(.white)
                            .padding(.horizontal, isMedia ? 20 : 12)
                            .padding(.vertical, isMedia ? 12 : 6)
                            .background(isMedia ? p.accentPrimary.opacity(0.28) : Color.clear)
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(isMedia ? p.accentPrimary : Color.clear, lineWidth: 1.5)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .opacity(max(0.05, min(1.0, sample.opacityMul)))
                            .scaleEffect(CGFloat(max(0.2, min(1.8, sample.scaleMul))))
                            .rotationEffect(.degrees(sample.rotationDeltaDeg))
                            .offset(x: CGFloat(sample.translateX * 0.6), y: CGFloat(sample.translateY * 0.6))
                    }
                    .frame(height: 112)
                    .clipped()
                }

                // Segmented Phase Tabs: In | Out | Loop
                HStack(spacing: 4) {
                    ForEach([("in", "In"), ("out", "Out"), ("loop", "Loop")], id: \.0) { id, title in
                        let active = phase == id
                        let hasVal: Bool = {
                            switch id {
                            case "in": return clip.animInId != nil
                            case "out": return clip.animOutId != nil
                            default: return clip.animLoopId != nil
                            }
                        }()
                        Button {
                            withAnimation(.easeInOut(duration: 0.16)) { phase = id }
                            store.haptic(0)
                        } label: {
                            HStack(spacing: 5) {
                                Text(title)
                                    .font(ClypraFont.sans(12.5, weight: active ? .bold : .medium))
                                if hasVal {
                                    Circle()
                                        .fill(active ? p.bgCanvas : p.accentPrimary)
                                        .frame(width: 5, height: 5)
                                }
                            }
                            .foregroundColor(active ? p.bgCanvas : p.textMuted)
                            .frame(maxWidth: .infinity).frame(height: 32)
                            .background(active ? p.textPrimary : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(3)
                .background(cardBg)
                .clipShape(RoundedRectangle(cornerRadius: 10))

                // Preset Grid (includes None clear tile)
                ScrollView(showsIndicators: false) {
                    LazyVGrid(columns: [
                        GridItem(.flexible(), spacing: 8),
                        GridItem(.flexible(), spacing: 8),
                        GridItem(.flexible(), spacing: 8)
                    ], spacing: 8) {
                        let noneActive = selectedId == nil || selectedId == "none"
                        Button {
                            store.updateSelectedAnimation(phase: phase, presetId: nil)
                            store.haptic(0)
                        } label: {
                            VStack(spacing: 4) {
                                Image(systemName: "nosign")
                                    .font(.system(size: 16, weight: .semibold))
                                Text("None")
                                    .font(ClypraFont.sans(11.5, weight: noneActive ? .bold : .medium))
                            }
                            .foregroundColor(noneActive ? p.accentPrimary : p.textMuted)
                            .frame(maxWidth: .infinity).frame(height: 62)
                            .background(noneActive ? p.accentPrimary.opacity(0.16) : cardBg)
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(noneActive ? p.accentPrimary : hairline, lineWidth: noneActive ? 1.3 : 0.7))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)

                        ForEach(presets) { preset in
                            let active = selectedId == preset.id
                            Button {
                                store.updateSelectedAnimation(
                                    phase: phase,
                                    presetId: preset.id,
                                    duration: phase == "loop" ? nil : Float(preset.defaultDuration),
                                    loopSpeed: phase == "loop" ? Float(loopSpeed) : nil
                                )
                                store.haptic(0)
                            } label: {
                                VStack(spacing: 4) {
                                    ZStack(alignment: .topTrailing) {
                                        Image(systemName: phase == "in" ? "arrow.down.right.circle" : (phase == "out" ? "arrow.up.right.circle" : "repeat.circle"))
                                            .font(.system(size: 18, weight: .semibold))
                                            .frame(maxWidth: .infinity)
                                        if preset.isFromApi {
                                            Circle().fill(p.success).frame(width: 5, height: 5).padding(2)
                                        }
                                    }
                                    Text(preset.name)
                                        .font(ClypraFont.sans(11, weight: active ? .bold : .medium))
                                        .lineLimit(1)
                                }
                                .foregroundColor(active ? p.accentPrimary : p.textPrimary)
                                .padding(.horizontal, 6)
                                .frame(maxWidth: .infinity).frame(height: 62)
                                .background(active ? p.accentPrimary.opacity(0.16) : cardBg)
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(active ? p.accentPrimary : hairline, lineWidth: active ? 1.3 : 0.7))
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // Duration / Speed Control
                if activePreset != nil {
                    VStack(alignment: .leading, spacing: 4) {
                        if phase == "loop" {
                            HStack {
                                Text("Loop Speed").font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textMuted)
                                Spacer()
                                Text(String(format: "%.2f×", loopSpeed)).font(ClypraFont.mono(11.5)).foregroundColor(p.accentPrimary)
                            }
                            Slider(value: Binding(
                                get: { loopSpeed },
                                set: { store.updateSelectedAnimation(phase: "loop", presetId: selectedId, loopSpeed: Float($0), recordHistory: false) }
                            ), in: 0.4...2.5, onEditingChanged: { editing in
                                if editing { store.beginHistoryGesture() } else { store.commitHistoryGesture("Animation Speed") }
                            })
                            .tint(p.accentPrimary)
                        } else {
                            HStack {
                                Text("Duration").font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textMuted)
                                Spacer()
                                Text(String(format: "%.2fs", inOutDur)).font(ClypraFont.mono(11.5)).foregroundColor(p.accentPrimary)
                            }
                            Slider(value: Binding(
                                get: { inOutDur },
                                set: { store.updateSelectedAnimation(phase: phase, presetId: selectedId, duration: Float($0), recordHistory: false) }
                            ), in: 0.15...min(3.0, max(0.3, clip.durationSec)), onEditingChanged: { editing in
                                if editing { store.beginHistoryGesture() } else { store.commitHistoryGesture("Animation Duration") }
                            })
                            .tint(p.accentPrimary)
                        }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(cardBg)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(.horizontal, 18)
            .padding(.bottom, 16)
            .background(isDark ? p.surfaceCard : Color.white)
            .presentationDetents([.height(490), .large])
            .presentationCornerRadius(ClypraRadius.sheet)
            .presentationDragIndicator(.hidden)
            .task {
                await catalog.refreshAllIfNeeded(isOnline: store.scenario.isOnline)
            }
        } else {
            EmptyView()
        }
    }
}
