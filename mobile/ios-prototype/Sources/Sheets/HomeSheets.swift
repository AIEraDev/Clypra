import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

private struct IntentBentoPreset: Identifiable {
    let id: String
    let title: String
    let resolution: String
    let accent: Color
    let boxW: CGFloat
    let boxH: CGFloat
}

struct NewProjectSheetView: View {
    @ObservedObject var store: PrototypeStore

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let tileBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        let intents: [IntentBentoPreset] = [
            IntentBentoPreset(id: "9:16", title: "Reel / Short", resolution: "1080×1920", accent: p.accentPrimary, boxW: 16, boxH: 26),
            IntentBentoPreset(id: "16:9", title: "YouTube", resolution: "1920×1080", accent: Color(hex: 0x34D399), boxW: 28, boxH: 16),
            IntentBentoPreset(id: "1:1", title: "Square", resolution: "1080×1080", accent: Color(hex: 0xF59E0B), boxW: 21, boxH: 21),
            IntentBentoPreset(id: "21:9", title: "Cinema", resolution: "2520×1080", accent: Color(hex: 0xA78BFA), boxW: 32, boxH: 14)
        ]

        VStack(alignment: .leading, spacing: 12) {
            // Grabber
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)
                .padding(.bottom, 0)

            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Start creating")
                        .font(ClypraFont.sans(20, weight: .bold))
                        .tracking(-0.4)
                        .foregroundColor(p.textPrimary)
                    Text("\(store.defaultFps) fps · pick a format to import media")
                        .font(ClypraFont.sans(12))
                        .foregroundColor(p.textMuted)
                }
                Spacer()
                Button { store.showNewProjectSheet = false } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                ForEach(intents) { preset in
                    let isDefault = store.defaultAspect == preset.id
                    Button {
                        store.createProject(name: "", aspectRatio: preset.id, openPickerAfter: true)
                    } label: {
                        VStack(alignment: .leading) {
                            HStack(alignment: .center) {
                                RoundedRectangle(cornerRadius: 4)
                                    .fill(preset.accent.opacity(0.18))
                                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(preset.accent, lineWidth: 1.75))
                                    .frame(width: preset.boxW, height: preset.boxH)
                                Spacer()
                                Text(preset.id)
                                    .font(ClypraFont.mono(11))
                                    .foregroundColor(isDefault ? preset.accent : p.textMuted)
                            }
                            Spacer()
                            VStack(alignment: .leading, spacing: 1) {
                                Text(preset.title)
                                    .font(ClypraFont.sans(14, weight: .bold))
                                    .foregroundColor(p.textPrimary)
                                Text(preset.resolution)
                                    .font(ClypraFont.mono(10.5))
                                    .foregroundColor(p.textMuted)
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity).frame(height: 106)
                        .background(tileBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .overlay(
                            RoundedRectangle(cornerRadius: 14)
                                .stroke(isDefault ? preset.accent.opacity(0.7) : Color.clear, lineWidth: 1.25)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }

            Button {
                store.createProject(name: "", aspectRatio: store.defaultAspect, openPickerAfter: false)
            } label: {
                HStack(spacing: 7) {
                    ClypraIcon(name: .launchPlus, size: 16)
                    Text("Blank Canvas · \(store.defaultAspect) · \(store.defaultFps) fps")
                        .font(ClypraFont.sans(13, weight: .semibold))
                }
                .foregroundColor(p.textPrimary)
                .frame(maxWidth: .infinity).frame(height: 48)
                .background(tileBg)
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)

            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 12)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(380), .medium])
        .presentationDragIndicator(.hidden)
    }
}

struct DebugScenarioSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        Form {
            Section("Fixtures") {
                HStack {
                    Button("Empty") { store.loadDebugFixture("empty") }.buttonStyle(.bordered)
                    Button("Short") { store.loadDebugFixture("short") }.buttonStyle(.bordered)
                    Button("Large 5T") { store.loadDebugFixture("long") }.buttonStyle(.bordered)
                }
            }
            Section("Force States") {
                Toggle("Force Export Failure", isOn: $store.scenario.exportShouldFail)
                Toggle("Permissions Granted", isOn: $store.scenario.permissionsGranted)
                Toggle("Limited Photo Access", isOn: $store.scenario.limitedPhotoAccess)
                Toggle("Online / Wi-Fi", isOn: $store.scenario.isOnline)
                Toggle("Low Battery (11%)", isOn: $store.scenario.lowBattery)
                Toggle("Frame-Time HUD", isOn: $store.scenario.showFrameHud)
            }
        }
        .presentationDetents([.medium, .large])
    }
}
