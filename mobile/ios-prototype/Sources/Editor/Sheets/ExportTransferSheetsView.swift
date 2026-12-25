import SwiftUI

struct ExportSettingsSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Export Settings").font(.headline)
            if store.scenario.lowBattery {
                Text("Low battery (11%) — 1080p recommended.").font(.caption).foregroundColor(store.palette.warning)
            }
            Text("Estimated size: ~\(store.exportConfig.estimatedSizeMb) MB").font(.caption).foregroundColor(store.palette.textMuted)
            Button("Start Export") {
                store.activeSheet = nil
                store.exportProgress = 0
                store.exportStage = .running
            }
            .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}

struct ExportOverlayView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        let p = store.palette
        ZStack {
            p.bgCanvas.opacity(0.96).ignoresSafeArea()
            VStack(spacing: ClypraSpacing.md) {
                switch store.exportStage {
                case .running:
                    ProgressView(value: store.exportProgress).frame(width: 200)
                    Text("\(Int(store.exportProgress * 100))%").font(.title2.bold()).foregroundColor(p.textPrimary)
                    Text("Live Activity active — safe to switch apps.").font(.caption).foregroundColor(p.textMuted)
                    Button("Cancel") { store.exportStage = .idle }.buttonStyle(.bordered)
                case .complete:
                    Image(systemName: "checkmark.circle.fill").font(.largeTitle).foregroundColor(p.success)
                    Text("Export Complete").font(.title2.bold()).foregroundColor(p.textPrimary)
                    Button("Done") { store.exportStage = .idle }.buttonStyle(.borderedProminent)
                case .failed:
                    Image(systemName: "exclamationmark.circle.fill").font(.largeTitle).foregroundColor(p.danger)
                    Text("Export Failed").font(.title2.bold()).foregroundColor(p.textPrimary)
                    Text(store.exportFailureReason).font(.caption).foregroundColor(p.textMuted)
                    Button("Retry at 1080p") {
                        store.scenario.exportShouldFail = false
                        store.exportProgress = 0
                        store.exportStage = .running
                    }.buttonStyle(.borderedProminent)
                case .idle:
                    EmptyView()
                }
            }
        }
        .task(id: store.exportStage) {
            if store.exportStage == .running {
                while store.exportProgress < 1.0 && store.exportStage == .running {
                    try? await Task.sleep(nanoseconds: 90_000_000)
                    store.exportProgress = min(1.0, store.exportProgress + 0.05)
                    if store.scenario.exportShouldFail && store.exportProgress >= 0.5 {
                        store.exportFailureReason = "Simulated encoder/storage error at 50%."
                        store.exportStage = .failed
                        return
                    }
                }
                if store.exportStage == .running { store.exportStage = .complete }
            }
        }
    }
}

struct SendToDesktopSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Send to Clypra Desktop (LocalSend v2)").font(.headline)
            if !store.scenario.isOnline {
                Text("Offline — connect phone and desktop to the same Wi-Fi.").font(.caption).foregroundColor(store.palette.warning)
            } else {
                Text("Clypra Desktop — MacBook Pro (192.168.1.42:53317)").font(.subheadline)
                Button("Send Project") { store.showToast("Sent project to Clypra Desktop"); store.activeSheet = nil }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            }
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}
