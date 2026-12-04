import SwiftUI

struct SpikeHarnessView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var engine: ClypraEngineHost?
    @State private var statusText: String = "Initializing engine..."
    @State private var telemetryText: String = "{}"
    @State private var eventLog: [String] = []

    var body: some View {
        VStack(spacing: 12) {
            Text("Clypra Mobile Engine Spike")
                .font(.headline)

            MetalSurfaceRepresentable(
                onAttach: { layer, width, height in
                    do {
                        let host = try ensureEngine()
                        try host.attach(metalLayer: layer, width: width, height: height)
                        try host.renderFrame()
                        statusText = "Surface attached (\(width)x\(height))"
                        telemetryText = (try? host.telemetryJson()) ?? "{}"
                    } catch {
                        statusText = "Attach error: \(error.localizedDescription)"
                    }
                },
                onResize: { width, height in
                    try? engine?.resize(width: width, height: height)
                }
            )
            .frame(maxWidth: .infinity, maxHeight: 280)
            .background(Color.black)
            .cornerRadius(8)

            Text(statusText)
                .font(.caption)
                .foregroundColor(.secondary)

            HStack {
                Button("Render Frame") {
                    do {
                        try engine?.renderFrame()
                        telemetryText = (try? engine?.telemetryJson()) ?? "{}"
                    } catch {
                        statusText = "Render error: \(error.localizedDescription)"
                    }
                }
                Button("Suspend") {
                    try? engine?.suspend()
                }
                Button("Resume") {
                    try? engine?.resume()
                }
            }
            .buttonStyle(.bordered)

            ScrollView {
                Text("Thermal: \(thermalLabel(ProcessInfo.processInfo.thermalState))\nTelemetry: \(telemetryText)\n\nEvents:\n" + eventLog.suffix(8).joined(separator: "\n"))
                    .font(.system(.caption2, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding()
        .onChange(of: scenePhase) { newPhase in
            switch newPhase {
            case .background:
                try? engine?.suspend()
            case .active:
                try? engine?.resume()
            default:
                break
            }
        }
    }

    private func ensureEngine() throws -> ClypraEngineHost {
        if let engine {
            return engine
        }
        let created = try ClypraEngineHost { json in
            eventLog.append(json)
        }
        self.engine = created
        return created
    }

    private func thermalLabel(_ state: ProcessInfo.ThermalState) -> String {
        switch state {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "unknown"
        }
    }
}
