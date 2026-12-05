import SwiftUI

struct SpikeHarnessView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var engine: ClypraEngineHost?
    @State private var statusText: String = "Initializing engine..."
    @State private var telemetryText: String = "{}"
    @State private var eventLog: [String] = []
    @State private var currentFrameIndex: UInt64 = 0

    var body: some View {
        VStack(spacing: 12) {
            Text("Clypra Mobile Engine Spike")
                .font(.headline)

            MetalSurfaceRepresentable(
                onAttach: { layer, width, height in
                    do {
                        let host = try ensureEngine()
                        try host.attach(metalLayer: layer, width: width, height: height)
                        if let clipPath = bundledFixturePath() {
                            try loadAndPresentClip(host: host, path: clipPath, frameIndex: 0, width: width, height: height)
                            statusText = "Rendered fixture frame 0 (\(width)x\(height))"
                        } else {
                            try host.renderFrame()
                            statusText = "Surface attached & rendered (\(width)x\(height))"
                        }
                        telemetryText = (try? host.telemetryJson()) ?? "{}"
                        NSLog("[ClypraMobileSpike] %@ telemetry=%@", statusText, telemetryText)
                    } catch {
                        statusText = "Attach error: \(error.localizedDescription)"
                        NSLog("[ClypraMobileSpike] ERROR: %@", statusText)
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
                Button("Next Frame") {
                    do {
                        guard let host = engine else { return }
                        currentFrameIndex = (currentFrameIndex + 1) % 30
                        if let clipPath = bundledFixturePath() {
                            try loadAndPresentClip(host: host, path: clipPath, frameIndex: currentFrameIndex, width: 640, height: 360)
                        } else {
                            try host.renderFrame()
                        }
                        telemetryText = (try? host.telemetryJson()) ?? "{}"
                        statusText = "Rendered frame \(currentFrameIndex)"
                    } catch {
                        statusText = "Render error: \(error.localizedDescription)"
                    }
                }
                Button("Suspend") {
                    try? engine?.suspend()
                    statusText = "Suspended"
                }
                Button("Resume") {
                    try? engine?.resume()
                    statusText = "Resumed"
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

    private func bundledFixturePath() -> String? {
        Bundle.main.path(forResource: "test-effect-fixture", ofType: "mov")
    }

    private func loadAndPresentClip(
        host: ClypraEngineHost,
        path: String,
        frameIndex: UInt64,
        width: UInt32,
        height: UInt32
    ) throws {
        let escapedPath = path
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
        let ticks = Int64(frameIndex) * 33_333
        let sceneJson = """
        {
          "contractVersion": 2,
          "requestId": "ios-spike:\(frameIndex)",
          "frameTime": { "frameIndex": \(frameIndex), "ticks": \(ticks), "timescale": 1000000 },
          "project": {
            "schemaVersion": 1,
            "projectRevision": "ios-spike",
            "frameRate": 30,
            "canvasWidth": \(width),
            "canvasHeight": \(height),
            "clearColor": [0.05, 0.08, 0.14, 1.0],
            "videoLayers": [
              {
                "layerId": "clip-1",
                "assetId": "fixture",
                "videoPath": "\(escapedPath)",
                "sourceTime": { "frameIndex": \(frameIndex), "ticks": \(ticks), "timescale": 1000000 },
                "x": 0.0,
                "y": 0.0,
                "width": \(width).0,
                "height": \(height).0,
                "opacity": 1.0,
                "zIndex": 0,
                "blendMode": "normal"
              }
            ]
          },
          "outputWidth": \(width),
          "outputHeight": \(height),
          "quality": "full",
          "colorPolicy": {
            "version": 1,
            "workingSpace": "linear-rec709",
            "outputFormat": "rgba8Srgb",
            "toneMapHdrToSdr": true,
            "displayProfile": "srgb-reference"
          },
          "renderGraphVersion": 1,
          "generation": \(frameIndex + 1)
        }
        """
        try host.loadScene(json: sceneJson)
        try host.renderFrame()
    }

    private func ensureEngine() throws -> ClypraEngineHost {
        if let engine {
            return engine
        }
        let created = try ClypraEngineHost { json in
            eventLog.append(json)
            NSLog("[ClypraMobileSpike] Event: %@", json)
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
