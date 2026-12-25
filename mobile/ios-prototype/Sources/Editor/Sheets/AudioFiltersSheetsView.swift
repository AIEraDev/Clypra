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
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Filters & Effects").font(.headline)
            Text("Tap any preset to preview non-destructively.").font(.caption).foregroundColor(store.palette.textMuted)
            Button("Done") { store.activeSheet = nil }.buttonStyle(.borderedProminent)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}
