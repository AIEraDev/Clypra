import SwiftUI

struct AudioSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var voSeconds: Double = 0
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Audio & Voice-Over").font(.headline)
            ForEach(DummyFixtures.mediaLibrary.filter { $0.kind == .audio }) { track in
                HStack {
                    Text(track.name).font(.subheadline)
                    Spacer()
                    Button("Add") { store.importMediaAssets([track], asOverlay: false) }.buttonStyle(.bordered)
                }
            }
            if !store.scenario.permissionsGranted {
                Text("Microphone denied — enable in Settings or Debug Menu.").font(.caption).foregroundColor(store.palette.warning)
                Button("Allow Microphone") { store.scenario.permissionsGranted = true }.buttonStyle(.borderedProminent)
            } else {
                Button(store.isRecordingVoiceOver ? "Stop Voice-Over (\(store.formatTimecode(voSeconds)))" : "Record Voice-Over") {
                    if store.isRecordingVoiceOver {
                        store.isRecordingVoiceOver = false
                        store.addVoiceOverClip(durationSec: voSeconds)
                        voSeconds = 0
                        store.activeSheet = nil
                    } else {
                        voSeconds = 0
                        store.isRecordingVoiceOver = true
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 48)
                .buttonStyle(.borderedProminent)
                .tint(store.isRecordingVoiceOver ? store.palette.danger : store.palette.accentPrimary)
            }
            Spacer()
        }
        .padding(ClypraSpacing.lg)
        .presentationDetents([.medium])
        .presentationCornerRadius(ClypraRadius.sheet)
        .task(id: store.isRecordingVoiceOver) {
            while store.isRecordingVoiceOver {
                try? await Task.sleep(nanoseconds: 200_000_000)
                voSeconds += 0.2
            }
        }
    }
}

struct FiltersEffectsSheetView: View {
    @ObservedObject var store: PrototypeStore
    private let presets = ["None", "Cinematic", "Warm", "Cool", "B&W"]
    private let effects = ["None", "Blur", "Glow", "Grain"]

    var body: some View {
        let p = store.palette
        let target = store.selectedClip ?? store.activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image })

        VStack(alignment: .leading, spacing: 14) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)

            HStack {
                Text("Filters, Color & Effects")
                    .font(ClypraFont.sans(16, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button("Reset") {
                    store.updateSelectedColorAndEffect(
                        filterPreset: "None",
                        exposure: 0,
                        contrast: 1,
                        saturation: 1,
                        effectKind: "None"
                    )
                }
                .font(ClypraFont.sans(13, weight: .semibold))
                .foregroundColor(p.accentPrimary)
            }

            // Filter Preset Chips (live GPU WGSL shader)
            HStack(spacing: 6) {
                ForEach(presets, id: \.self) { name in
                    let active = (target?.filterPreset ?? "None") == name
                    Button {
                        store.updateSelectedColorAndEffect(filterPreset: name)
                    } label: {
                        Text(name)
                            .font(ClypraFont.sans(11.5, weight: active ? .bold : .medium))
                            .foregroundColor(active ? p.accentOnPrimary : p.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 32)
                            .background(active ? p.accentPrimary : p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                }
            }

            // Live Exposure / Contrast / Saturation Sliders (zero FFmpeg decode!)
            VStack(alignment: .leading, spacing: 6) {
                Text(String(format: "Exposure  %.2f EV", target?.exposure ?? 0))
                    .font(ClypraFont.mono(11)).foregroundColor(p.textMuted)
                Slider(
                    value: Binding(
                        get: { Double(target?.exposure ?? 0) },
                        set: { store.updateSelectedColorAndEffect(exposure: Float($0), recordHistory: false) }
                    ),
                    in: -1.5...1.5
                ).tint(p.accentPrimary)

                Text(String(format: "Contrast  %.2f", target?.contrast ?? 1))
                    .font(ClypraFont.mono(11)).foregroundColor(p.textMuted)
                Slider(
                    value: Binding(
                        get: { Double(target?.contrast ?? 1) },
                        set: { store.updateSelectedColorAndEffect(contrast: Float($0), recordHistory: false) }
                    ),
                    in: 0.4...1.8
                ).tint(p.accentPrimary)

                Text(String(format: "Saturation  %.2f", target?.saturation ?? 1))
                    .font(ClypraFont.mono(11)).foregroundColor(p.textMuted)
                Slider(
                    value: Binding(
                        get: { Double(target?.saturation ?? 1) },
                        set: { store.updateSelectedColorAndEffect(saturation: Float($0), recordHistory: false) }
                    ),
                    in: 0.0...2.0
                ).tint(p.accentPrimary)
            }

            // GPU Effect Chips
            HStack(spacing: 6) {
                ForEach(effects, id: \.self) { name in
                    let active = (target?.effectKind ?? "None") == name
                    Button {
                        store.updateSelectedColorAndEffect(effectKind: name)
                    } label: {
                        Text(name)
                            .font(ClypraFont.sans(11.5, weight: active ? .bold : .medium))
                            .foregroundColor(active ? p.accentOnPrimary : p.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 32)
                            .background(active ? p.accentPrimary : p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                }
            }

            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(p.surfaceCard)
        .presentationDetents([.height(390)])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }
}
