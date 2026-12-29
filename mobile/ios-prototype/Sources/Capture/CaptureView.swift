@preconcurrency import AVFoundation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// Real AVFoundation camera capture booth (live preview, front/back flip, torch, real `.mov` recording,
/// runtime permissions, graceful Simulator fallback — zero `DummyFixtures`).
@MainActor
final class CameraBoothController: NSObject, ObservableObject {
    enum PermissionState { case undetermined, granted, denied, unavailable }

    let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "com.clypra.camera-booth")
    private let movieOutput = AVCaptureMovieFileOutput()
    private var activeVideoDevice: AVCaptureDevice?
    private var configured = false
    private var timer: Timer?
    private var startedAt: Date?
    var discardPendingRecording: Bool = false

    @Published var permissionState: PermissionState = .undetermined
    @Published var isRecording: Bool = false
    @Published var isFrontCamera: Bool = false
    @Published var isTorchOn: Bool = false
    @Published var elapsedSec: Double = 0
    @Published var recordedURL: URL? = nil
    @Published var recordedDurationSec: Double = 0
    @Published var statusError: String? = nil

    var hasPhysicalCamera: Bool {
        AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) != nil ||
        AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) != nil
    }

    func prepare() {
        guard hasPhysicalCamera else {
            permissionState = .unavailable
            return
        }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            permissionState = .granted
            configureAndStart()
        case .notDetermined:
            permissionState = .undetermined
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.permissionState = granted ? .granted : .denied
                    ClypraEngineHost.devLog(category: "capture", msg: "camera_permission", fieldsJson: "{\"granted\":\(granted)}")
                    if granted {
                        self.requestMicAndStart()
                    }
                }
            }
        default:
            permissionState = .denied
        }
    }

    private func requestMicAndStart() {
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] _ in
            Task { @MainActor [weak self] in self?.configureAndStart() }
        }
    }

    private func configureAndStart() {
        guard !configured else {
            let sess = session
            sessionQueue.async {
                if !sess.isRunning { sess.startRunning() }
            }
            return
        }
        configured = true
        let useFront = isFrontCamera
        let sess = session
        let movie = movieOutput
        sessionQueue.async { [weak self] in
            sess.beginConfiguration()
            sess.sessionPreset = .hd1280x720
            let pos: AVCaptureDevice.Position = useFront ? .front : .back
            if let videoDev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: pos)
                ?? AVCaptureDevice.default(for: .video),
               let vInput = try? AVCaptureDeviceInput(device: videoDev),
               sess.canAddInput(vInput) {
                sess.addInput(vInput)
                Task { @MainActor [weak self] in self?.activeVideoDevice = videoDev }
            }
            if AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
               let audioDev = AVCaptureDevice.default(for: .audio),
               let aInput = try? AVCaptureDeviceInput(device: audioDev),
               sess.canAddInput(aInput) {
                sess.addInput(aInput)
            }
            if sess.canAddOutput(movie) {
                sess.addOutput(movie)
            }
            sess.commitConfiguration()
            sess.startRunning()
        }
    }

    func stopSession() {
        if isRecording { stopRecording() }
        timer?.invalidate()
        timer = nil
        let sess = session
        sessionQueue.async {
            if sess.isRunning { sess.stopRunning() }
        }
    }

    func flipCamera() {
        guard !isRecording, hasPhysicalCamera else { return }
        isFrontCamera.toggle()
        isTorchOn = false
        let pos: AVCaptureDevice.Position = isFrontCamera ? .front : .back
        let sess = session
        sessionQueue.async { [weak self] in
            sess.beginConfiguration()
            for input in sess.inputs {
                if let devInput = input as? AVCaptureDeviceInput, devInput.device.hasMediaType(.video) {
                    sess.removeInput(devInput)
                }
            }
            if let dev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: pos),
               let input = try? AVCaptureDeviceInput(device: dev),
               sess.canAddInput(input) {
                sess.addInput(input)
                Task { @MainActor [weak self] in self?.activeVideoDevice = dev }
            }
            sess.commitConfiguration()
        }
    }

    func toggleTorch() {
        guard let dev = activeVideoDevice, dev.hasTorch, !isFrontCamera else { return }
        do {
            try dev.lockForConfiguration()
            let next = !isTorchOn
            dev.torchMode = next ? .on : .off
            dev.unlockForConfiguration()
            isTorchOn = next
        } catch {
            statusError = "Torch unavailable"
        }
    }

    func startRecording() {
        guard permissionState == .granted, !isRecording else { return }
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let mediaDir = docs.appendingPathComponent("media", isDirectory: true)
        try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let outURL = mediaDir.appendingPathComponent("cam_\(UUID().uuidString.prefix(8).lowercased()).mov")
        try? FileManager.default.removeItem(at: outURL)

        statusError = nil
        recordedURL = nil
        recordedDurationSec = 0
        startedAt = Date()
        elapsedSec = 0
        isRecording = true
        movieOutput.startRecording(to: outURL, recordingDelegate: self)
        ClypraEngineHost.devLog(category: "capture", msg: "capture_start", fieldsJson: "{\"file\":\"\(outURL.lastPathComponent)\"}")
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, let start = self.startedAt else { return }
                self.elapsedSec = Date().timeIntervalSince(start)
            }
        }
    }

    func stopRecording() {
        guard isRecording else { return }
        timer?.invalidate()
        timer = nil
        movieOutput.stopRecording()
        isRecording = false
    }

    func discardTake() {
        if let url = recordedURL {
            try? FileManager.default.removeItem(at: url)
        }
        recordedURL = nil
        recordedDurationSec = 0
        elapsedSec = 0
    }
}

extension CameraBoothController: AVCaptureFileOutputRecordingDelegate {
    nonisolated func fileOutput(
        _ output: AVCaptureFileOutput,
        didFinishRecordingTo outputFileURL: URL,
        from connections: [AVCaptureConnection],
        error: Error?
    ) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.isRecording = false
            self.timer?.invalidate()
            self.timer = nil
            if self.discardPendingRecording {
                self.discardPendingRecording = false
                try? FileManager.default.removeItem(at: outputFileURL)
                return
            }
            if let error {
                let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'")
                ClypraEngineHost.devLog(category: "capture", level: "error", msg: "capture_error", fieldsJson: "{\"err\":\"\(safe)\"}")
                self.statusError = "Recording failed — try again."
                return
            }
            let asset = AVURLAsset(url: outputFileURL)
            let cmDur = (try? await asset.load(.duration)) ?? .zero
            let dur = max(0.3, CMTimeGetSeconds(cmDur))
            self.recordedURL = outputFileURL
            self.recordedDurationSec = dur.isFinite ? dur : max(0.5, self.elapsedSec)
            ClypraEngineHost.devLog(
                category: "capture",
                msg: "capture_saved",
                fieldsJson: String(format: "{\"file\":\"%@\",\"dur\":%.2f}", outputFileURL.lastPathComponent, self.recordedDurationSec)
            )
        }
    }
}

private struct CameraPreviewLayerView: UIViewRepresentable {
    let session: AVCaptureSession

    final class PreviewUIView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> PreviewUIView {
        let v = PreviewUIView()
        v.previewLayer.session = session
        v.previewLayer.videoGravity = .resizeAspectFill
        return v
    }

    func updateUIView(_ uiView: PreviewUIView, context: Context) {
        uiView.previewLayer.session = session
    }
}

struct CaptureView: View {
    @ObservedObject var store: PrototypeStore
    @StateObject private var camera = CameraBoothController()
    @State private var showDiscardConfirm: Bool = false

    var body: some View {
        let p = store.palette
        ZStack {
            Color.black.ignoresSafeArea()

            if camera.permissionState == .granted {
                CameraPreviewLayerView(session: camera.session)
                    .ignoresSafeArea()
            } else {
                VStack(spacing: 14) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 18)
                            .fill(p.accentPrimary.opacity(0.14))
                            .frame(width: 68, height: 68)
                        ClypraIcon(name: .launchCameraBooth, size: 28)
                            .foregroundColor(p.accentPrimary)
                    }
                    if camera.permissionState == .unavailable {
                        Text("Camera unavailable")
                            .font(ClypraFont.sans(18, weight: .bold))
                            .foregroundColor(.white)
                        Text("This device has no camera sensor. Import videos or photos from your library instead.")
                            .font(ClypraFont.sans(13))
                            .foregroundColor(.white.opacity(0.68))
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 36)
                        Button {
                            store.homeTab = .edit
                            store.createProject(name: "Imported Edit", aspectRatio: store.defaultAspect, openPickerAfter: true)
                        } label: {
                            Text("Import Media")
                                .font(ClypraFont.sans(14, weight: .bold))
                                .foregroundColor(p.accentOnPrimary)
                                .padding(.horizontal, 22)
                                .frame(height: 44)
                                .background(p.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .padding(.top, 4)
                    } else if camera.permissionState == .denied {
                        Text("Camera access needed")
                            .font(ClypraFont.sans(18, weight: .bold))
                            .foregroundColor(.white)
                        Text("Enable Camera access in Settings to record clips directly into Clypra.")
                            .font(ClypraFont.sans(13))
                            .foregroundColor(.white.opacity(0.68))
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 36)
                        Button("Open Settings") {
                            if let url = URL(string: UIApplication.openSettingsURLString) {
                                UIApplication.shared.open(url)
                            }
                        }
                        .font(ClypraFont.sans(14, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 22)
                        .frame(height: 44)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                    } else {
                        ProgressView().tint(.white)
                        Text("Starting camera…")
                            .font(ClypraFont.sans(13))
                            .foregroundColor(.white.opacity(0.7))
                    }
                }
            }

            VStack {
                // Top bar
                HStack(spacing: 12) {
                    Button {
                        if camera.isRecording {
                            showDiscardConfirm = true
                        } else {
                            camera.stopSession()
                            store.returnFromCapture()
                        }
                    } label: {
                        ClypraIcon(name: .close, size: 16)
                            .foregroundColor(.white)
                            .frame(width: 38, height: 38)
                            .background(Color.black.opacity(0.45))
                            .clipShape(Circle())
                    }

                    Spacer()

                    if camera.isRecording {
                        HStack(spacing: 6) {
                            Circle().fill(p.danger).frame(width: 8, height: 8)
                            Text(formatTimer(camera.elapsedSec))
                                .font(ClypraFont.mono(13))
                                .foregroundColor(.white)
                        }
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(Color.black.opacity(0.58))
                        .clipShape(Capsule())
                    } else {
                        Text(store.defaultAspect)
                            .font(ClypraFont.sans(12, weight: .semibold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 12).padding(.vertical, 6)
                            .background(Color.black.opacity(0.45))
                            .clipShape(Capsule())
                    }

                    Spacer()

                    if camera.permissionState == .granted && !camera.isFrontCamera {
                        Button { camera.toggleTorch() } label: {
                            Image(systemName: camera.isTorchOn ? "bolt.fill" : "bolt.slash")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundColor(camera.isTorchOn ? .yellow : .white)
                                .frame(width: 38, height: 38)
                                .background(Color.black.opacity(0.45))
                                .clipShape(Circle())
                        }
                    } else {
                        Color.clear.frame(width: 38, height: 38)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)

                if let err = camera.statusError {
                    Text(err)
                        .font(ClypraFont.sans(12, weight: .semibold))
                        .foregroundColor(.white)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(p.danger.opacity(0.85))
                        .clipShape(Capsule())
                        .padding(.top, 6)
                }

                Spacer()

                // Bottom controls
                if camera.permissionState == .granted {
                    HStack {
                        if camera.recordedURL != nil, !camera.isRecording {
                            Button {
                                camera.discardTake()
                            } label: {
                                Text("Retake")
                                    .font(ClypraFont.sans(13.5, weight: .semibold))
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 14)
                                    .frame(height: 40)
                                    .background(Color.black.opacity(0.55))
                                    .clipShape(Capsule())
                            }
                        } else {
                            Button { camera.flipCamera() } label: {
                                Image(systemName: "arrow.triangle.2.circlepath.camera")
                                    .font(.system(size: 18, weight: .semibold))
                                    .foregroundColor(.white)
                                    .frame(width: 46, height: 46)
                                    .background(Color.black.opacity(0.48))
                                    .clipShape(Circle())
                            }
                            .disabled(camera.isRecording)
                        }

                        Spacer()

                        Button {
                            if camera.isRecording {
                                camera.stopRecording()
                            } else {
                                camera.startRecording()
                            }
                        } label: {
                            ZStack {
                                Circle()
                                    .stroke(Color.white, lineWidth: 4)
                                    .frame(width: 74, height: 74)
                                if camera.isRecording {
                                    RoundedRectangle(cornerRadius: 6)
                                        .fill(p.danger)
                                        .frame(width: 28, height: 28)
                                } else {
                                    Circle()
                                        .fill(p.danger)
                                        .frame(width: 60, height: 60)
                                }
                            }
                        }

                        Spacer()

                        if let recUrl = camera.recordedURL, !camera.isRecording {
                            Button {
                                let dur = max(0.5, camera.recordedDurationSec)
                                let name = recUrl.lastPathComponent
                                camera.stopSession()
                                store.createProject(name: "Camera Take", aspectRatio: store.defaultAspect, openPickerAfter: false)
                                store.importMediaAssets([
                                    MediaAsset(id: recUrl.path, name: name, kind: .video, durationSec: dur, aspectLabel: store.defaultAspect, colorSeedHex: 0x28477F)
                                ], asOverlay: false)
                                camera.recordedURL = nil
                            } label: {
                                Text("Use Clip")
                                    .font(ClypraFont.sans(13.5, weight: .bold))
                                    .foregroundColor(p.accentOnPrimary)
                                    .padding(.horizontal, 16)
                                    .frame(height: 40)
                                    .background(p.accentPrimary)
                                    .clipShape(Capsule())
                            }
                        } else {
                            Color.clear.frame(width: 46, height: 46)
                        }
                    }
                    .padding(.horizontal, 28)
                    .padding(.bottom, 28)
                }
            }
        }
        .onAppear { camera.prepare() }
        .onDisappear { camera.stopSession() }
        .alert("Discard recording?", isPresented: $showDiscardConfirm) {
            Button("Discard & Exit", role: .destructive) {
                camera.discardPendingRecording = camera.isRecording
                camera.stopSession()
                if let url = camera.recordedURL {
                    try? FileManager.default.removeItem(at: url)
                    camera.recordedURL = nil
                }
                store.returnFromCapture()
            }
            Button("Keep Recording", role: .cancel) {}
        } message: {
            Text("The active camera take will be discarded.")
        }
    }

    private func formatTimer(_ sec: Double) -> String {
        let s = max(0, Int(sec.rounded(.down)))
        return String(format: "%02d:%02d", s / 60, s % 60)
    }
}
