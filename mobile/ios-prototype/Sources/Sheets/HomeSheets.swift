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
    @State private var selectedAspect: String = "9:16"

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

            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Start creating")
                        .font(ClypraFont.sans(20, weight: .bold))
                        .tracking(-0.4)
                        .foregroundColor(p.textPrimary)
                    Text("\(store.defaultFps) fps · pick a format, then tap Create")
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
                    let isSelected = selectedAspect == preset.id
                    Button {
                        selectedAspect = preset.id
                        store.haptic(0)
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
                                    .foregroundColor(isSelected ? preset.accent : p.textMuted)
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
                                .stroke(isSelected ? preset.accent.opacity(0.7) : Color.clear, lineWidth: 1.25)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }

            Button {
                store.createProject(name: "", aspectRatio: selectedAspect, openPickerAfter: false)
            } label: {
                Text("Create")
                    .font(ClypraFont.sans(14, weight: .bold))
                    .foregroundColor(p.accentOnPrimary)
                    .frame(maxWidth: .infinity).frame(height: 48)
                    .background(p.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
                }
                .padding(.bottom, 12)
            }
        }
        .padding(.horizontal, 18)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(392), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .onAppear { selectedAspect = store.defaultAspect }
    }
}

/// Matching Android `ProjectActionsSheet` bottom sheet for project item actions.
struct ProjectActionsSheetView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project

    var body: some View {
        let p = store.palette
        let isDark = p.isDark

        VStack(alignment: .leading, spacing: 8) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)
                .padding(.bottom, 8)

            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 8) {
            Text(project.name)
                .font(ClypraFont.sans(16, weight: .bold))
                .foregroundColor(p.textPrimary)
                .lineLimit(1)
                .padding(.bottom, 4)

            row(icon: .video, title: "Open", tint: p.textPrimary) {
                store.projectMenuTarget = nil
                store.openProject(project.id)
            }
            row(icon: .duplicate, title: "Duplicate", tint: p.textPrimary) {
                store.projectMenuTarget = nil
                store.duplicateProject(project)
            }
            row(icon: .launchPhoneTransfer, title: "Send to Desktop", tint: p.textPrimary) {
                store.projectMenuTarget = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
                    store.activeSheet = .sendToDesktop
                }
            }
            row(icon: .trash, title: "Delete Project", tint: p.danger) {
                let target = project
                store.projectMenuTarget = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
                    store.deleteProjectConfirmTarget = target
                }
            }
                }
                .padding(.bottom, 16)
            }
        }
        .padding(.horizontal, 18)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(292), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }

    private func row(icon: ClypraIconName, title: String, tint: Color, action: @escaping () -> Void) -> some View {
        let p = store.palette
        return Button(action: action) {
            HStack(spacing: 12) {
                ClypraIcon(name: icon, size: 18)
                    .foregroundColor(tint)
                    .frame(width: 22, height: 22)
                Text(title)
                    .font(ClypraFont.sans(14.5, weight: .medium))
                    .foregroundColor(tint)
                Spacer()
            }
            .padding(.horizontal, 12)
            .frame(height: 46)
            .background(p.surfaceRaised.opacity(p.isDark ? 0.65 : 0.9))
            .clipShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }
}

/// Flagship destructive confirmation sheet for deleting a project.
/// Shows the real project thumbnail & metadata and reassures users original phone media stays safe.
struct DeleteProjectSheetView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let controlBg = isDark ? Color.white.opacity(0.06) : Color(hex: 0xF1F5F9)
        let cardBg = isDark ? Color.white.opacity(0.04) : Color(hex: 0xF8FAFC)
        let hairline = isDark ? Color.white.opacity(0.09) : p.borderDefault
        let clipLabel = project.clips.count == 1 ? "1 clip" : "\(project.clips.count) clips"

        VStack(spacing: 0) {
            Capsule()
                .fill(p.textMuted.opacity(0.32))
                .frame(width: 36, height: 4)
                .padding(.top, 10)
                .padding(.bottom, 12)

            ScrollView(showsIndicators: false) {
                VStack(spacing: 0) {
            ZStack {
                RoundedRectangle(cornerRadius: 16)
                    .fill(p.danger.opacity(0.12))
                    .frame(width: 56, height: 56)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16)
                            .stroke(p.danger.opacity(0.24), lineWidth: 1)
                    )
                ClypraIcon(name: .trash, size: 24)
                    .foregroundColor(p.danger)
            }

            Text("Delete project?")
                .font(ClypraFont.sans(18, weight: .bold))
                .tracking(-0.3)
                .foregroundColor(p.textPrimary)
                .padding(.top, 16)

            Text("This permanently removes the project and its timeline edits. Your original phone videos and photos won’t be deleted.")
                .font(ClypraFont.sans(13))
                .lineSpacing(3.5)
                .foregroundColor(p.textMuted)
                .multilineTextAlignment(.center)
                .padding(.top, 8)
                .padding(.horizontal, 6)

            // Live project preview card
            HStack(spacing: 12) {
                ProjectPosterImage(store: store, project: project, showPlayFallback: false)
                    .frame(width: 64, height: 42)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(hairline, lineWidth: 0.5))

                VStack(alignment: .leading, spacing: 2) {
                    Text(project.name)
                        .font(ClypraFont.sans(13.5, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                        .lineLimit(1)
                    Text("\(project.aspectRatio) · \(store.formatTimecode(project.totalDurationSec)) · \(clipLabel)")
                        .font(ClypraFont.sans(11.5))
                        .foregroundColor(p.textMuted)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(10)
            .background(cardBg)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(hairline, lineWidth: 0.5))
            .padding(.top, 18)

            // Uniform dual action buttons
            HStack(spacing: 10) {
                Button {
                    store.deleteProjectConfirmTarget = nil
                } label: {
                    Text("Cancel")
                        .font(ClypraFont.sans(14, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 46)
                        .background(controlBg)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairline, lineWidth: 0.5))
                }
                .buttonStyle(.plain)

                Button {
                    store.haptic(1)
                    store.deleteProject(project)
                } label: {
                    HStack(spacing: 6) {
                        ClypraIcon(name: .trash, size: 15)
                        Text("Delete")
                            .font(ClypraFont.sans(14, weight: .bold))
                    }
                    .foregroundColor(p.onDanger)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(p.danger)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 20)
                }
                .padding(.bottom, 18)
            }
        }
        .padding(.horizontal, 18)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(352), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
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
        .presentationCornerRadius(ClypraRadius.sheet)
    }
}
