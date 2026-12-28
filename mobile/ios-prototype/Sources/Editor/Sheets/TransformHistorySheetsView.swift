import SwiftUI

struct TransformBlendSheetView: View {
    @ObservedObject var store: PrototypeStore
    let blendModes = ["Normal", "Multiply", "Screen", "Overlay"]
    let fitModes: [(id: String, label: String)] = [
        ("Fit", "Fit"),
        ("Fill", "Fill"),
        ("Stretch", "Stretch"),
        ("Original", "Orig")
    ]

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        if let target = store.selectedClip {
            VStack(alignment: .leading, spacing: 14) {
                Capsule()
                    .fill(p.textMuted.opacity(0.35))
                    .frame(width: 36, height: 4)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 10)

                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Transform & Blend")
                            .font(ClypraFont.sans(18, weight: .bold))
                            .tracking(-0.3)
                            .foregroundColor(p.textPrimary)
                        Text("Drag, pinch, or rotate on canvas")
                            .font(ClypraFont.sans(11.5))
                            .foregroundColor(p.textMuted)
                    }
                    Spacer()
                    Button("Reset") {
                        store.resetSelectedTransform()
                        store.haptic(0)
                    }
                    .font(ClypraFont.sans(12.5, weight: .semibold))
                    .foregroundColor(p.accentPrimary)
                    .padding(.horizontal, 10)
                    .frame(height: 30)
                    .background(p.accentPrimary.opacity(0.14))
                    .clipShape(Capsule())

                    Button { store.activeSheet = nil } label: {
                        ClypraIcon(name: .close, size: 14)
                            .foregroundColor(p.textPrimary)
                            .frame(width: 30, height: 30)
                            .background(glassBg)
                            .clipShape(Circle())
                    }
                }

                // Numeric Position / Scale / Rotation Readout Strip
                HStack(spacing: 0) {
                    VStack(spacing: 2) {
                        Text("POS X / Y").font(ClypraFont.sans(9.5, weight: .semibold)).foregroundColor(p.textMuted)
                        Text(String(format: "%.0f%%, %.0f%%", target.offsetX * 100, target.offsetY * 100))
                            .font(ClypraFont.mono(11.5, weight: .bold)).foregroundColor(p.textPrimary)
                    }.frame(maxWidth: .infinity)
                    Rectangle().fill(p.borderDefault.opacity(0.6)).frame(width: 0.7, height: 22)
                    VStack(spacing: 2) {
                        Text("SCALE").font(ClypraFont.sans(9.5, weight: .semibold)).foregroundColor(p.textMuted)
                        Text(String(format: "%.0f%%", target.scale * 100))
                            .font(ClypraFont.mono(11.5, weight: .bold)).foregroundColor(p.accentPrimary)
                    }.frame(maxWidth: .infinity)
                    Rectangle().fill(p.borderDefault.opacity(0.6)).frame(width: 0.7, height: 22)
                    VStack(spacing: 2) {
                        Text("ROTATE").font(ClypraFont.sans(9.5, weight: .semibold)).foregroundColor(p.textMuted)
                        Text(String(format: "%.0f°", target.rotationDeg))
                            .font(ClypraFont.mono(11.5, weight: .bold)).foregroundColor(p.textPrimary)
                    }.frame(maxWidth: .infinity)
                }
                .padding(.vertical, 9)
                .background(cardBg)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.borderDefault.opacity(0.5), lineWidth: 0.75))
                .clipShape(RoundedRectangle(cornerRadius: 12))

                // Canvas Fit & Flip card
                VStack(alignment: .leading, spacing: 10) {
                    Text("CANVAS FIT")
                        .font(ClypraFont.sans(10.5, weight: .semibold))
                        .tracking(0.6)
                        .foregroundColor(p.textMuted)
                    HStack(spacing: 6) {
                        ForEach(fitModes, id: \.id) { mode in
                            let active = target.fitMode == mode.id
                            Button {
                                store.updateSelectedTransform(fitMode: mode.id, label: mode.id)
                                store.haptic(0)
                            } label: {
                                Text(mode.label)
                                    .font(ClypraFont.sans(12.5, weight: active ? .bold : .medium))
                                    .foregroundColor(active ? p.accentOnPrimary : p.textPrimary)
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 36)
                                    .background(active ? p.accentPrimary : p.surfaceCard)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .stroke(active ? Color.clear : p.borderDefault.opacity(0.65), lineWidth: 0.75)
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    HStack(spacing: 8) {
                        let fx = target.flipX
                        let fy = target.flipY
                        Button {
                            store.updateSelectedTransform(flipX: !fx, label: "Flip H")
                            store.haptic(0)
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "arrow.left.and.right.righttriangle.left.righttriangle.right")
                                    .font(.system(size: 13, weight: .semibold))
                                Text("Flip H").font(ClypraFont.sans(12.5, weight: fx ? .bold : .medium))
                            }
                            .foregroundColor(fx ? p.accentOnPrimary : p.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 38)
                            .background(fx ? p.accentPrimary : p.surfaceCard)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(fx ? Color.clear : p.borderDefault.opacity(0.65), lineWidth: 0.75)
                            )
                        }
                        .buttonStyle(.plain)

                        Button {
                            store.updateSelectedTransform(flipY: !fy, label: "Flip V")
                            store.haptic(0)
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "arrow.up.and.down.righttriangle.up.righttriangle.down")
                                    .font(.system(size: 13, weight: .semibold))
                                Text("Flip V").font(ClypraFont.sans(12.5, weight: fy ? .bold : .medium))
                            }
                            .foregroundColor(fy ? p.accentOnPrimary : p.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 38)
                            .background(fy ? p.accentPrimary : p.surfaceCard)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(fy ? Color.clear : p.borderDefault.opacity(0.65), lineWidth: 0.75)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(14)
                .background(cardBg)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.borderDefault.opacity(0.5), lineWidth: 0.75))
                .clipShape(RoundedRectangle(cornerRadius: 14))

                // Opacity & Blend Mode card
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("OPACITY")
                            .font(ClypraFont.sans(10.5, weight: .semibold))
                            .tracking(0.6)
                            .foregroundColor(p.textMuted)
                        Spacer()
                        Text("\(Int((target.opacity * 100).rounded()))%")
                            .font(ClypraFont.mono(12))
                            .foregroundColor(p.accentPrimary)
                    }
                    Slider(value: Binding(
                        get: { Double(target.opacity) },
                        set: { store.updateSelectedTransform(opacity: Float($0), label: "Opacity") }
                    ), in: 0...1)
                    .tint(p.accentPrimary)

                    Text("BLEND MODE")
                        .font(ClypraFont.sans(10.5, weight: .semibold))
                        .tracking(0.6)
                        .foregroundColor(p.textMuted)
                        .padding(.top, 2)
                    HStack(spacing: 6) {
                        ForEach(blendModes, id: \.self) { m in
                            let active = target.blendMode == m
                            Button {
                                store.updateSelectedTransform(blendMode: m, label: "Blend \(m)")
                                store.haptic(0)
                            } label: {
                                Text(m)
                                    .font(ClypraFont.sans(12, weight: active ? .bold : .medium))
                                    .foregroundColor(active ? p.accentOnPrimary : p.textPrimary)
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 36)
                                    .background(active ? p.accentPrimary : p.surfaceCard)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .stroke(active ? Color.clear : p.borderDefault.opacity(0.65), lineWidth: 0.75)
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(14)
                .background(cardBg)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.borderDefault.opacity(0.5), lineWidth: 0.75))
                .clipShape(RoundedRectangle(cornerRadius: 14))

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 18)
            .padding(.bottom, 16)
            .background(p.surfaceCard)
            .presentationDetents([.height(486), .large])
            .presentationCornerRadius(ClypraRadius.sheet)
            .presentationDragIndicator(.hidden)
        } else {
            EmptyView()
        }
    }
}

struct HistorySheetView: View {
    @ObservedObject var store: PrototypeStore

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        VStack(alignment: .leading, spacing: 14) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Edit History")
                        .font(ClypraFont.sans(18, weight: .bold))
                        .tracking(-0.3)
                        .foregroundColor(p.textPrimary)
                    Text(store.history.isEmpty ? "No changes yet" : "\(store.history.count) action(s) in this session")
                        .font(ClypraFont.sans(11.5))
                        .foregroundColor(p.textMuted)
                }
                Spacer()
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 14)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 30, height: 30)
                        .background(glassBg)
                        .clipShape(Circle())
                }
            }

            if store.history.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "clock.arrow.circlepath")
                        .font(.system(size: 26, weight: .medium))
                        .foregroundColor(p.textMuted.opacity(0.75))
                    Text("No edits recorded yet")
                        .font(ClypraFont.sans(14, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                    Text("Splits, trims, transforms, and text edits appear here for instant Undo.")
                        .font(ClypraFont.sans(12))
                        .foregroundColor(p.textMuted)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 36)
                .padding(.horizontal, 16)
                .background(cardBg)
                .clipShape(RoundedRectangle(cornerRadius: 16))
            } else {
                ScrollView {
                    VStack(spacing: 8) {
                        ForEach(Array(store.history.enumerated()), id: \.element.id) { idx, cmd in
                            let isCurrent = idx == store.historyCursor
                            HStack(spacing: 12) {
                                Text("\(idx + 1)")
                                    .font(ClypraFont.mono(11))
                                    .foregroundColor(isCurrent ? p.accentOnPrimary : p.textMuted)
                                    .frame(width: 24, height: 24)
                                    .background(isCurrent ? p.accentPrimary : p.surfaceCard)
                                    .clipShape(Circle())
                                Text(cmd.label)
                                    .font(ClypraFont.sans(13.5, weight: isCurrent ? .bold : .medium))
                                    .foregroundColor(p.textPrimary)
                                    .lineLimit(1)
                                Spacer()
                                Text(cmd.timestampLabel)
                                    .font(ClypraFont.mono(11))
                                    .foregroundColor(p.textMuted)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 11)
                            .background(isCurrent ? p.accentPrimary.opacity(0.14) : cardBg)
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(isCurrent ? p.accentPrimary : p.borderDefault.opacity(0.5), lineWidth: isCurrent ? 1.25 : 0.75)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .contentShape(Rectangle())
                            .onTapGesture {
                                store.jumpToHistory(idx)
                            }
                        }
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(p.surfaceCard)
        .presentationDetents([.medium, .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }
}
