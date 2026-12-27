import SwiftUI
import AVFoundation
import UniformTypeIdentifiers

struct AudioSheetView: View {
    @ObservedObject var store: PrototypeStore
    @ObservedObject private var recorder = VoiceOverRecorder.shared
    @State private var showAudioImporter: Bool = false
    @State private var levelHistory: [CGFloat] = Array(repeating: 0.14, count: 16)

    var body: some View {
        let p = store.palette
        let binAudio = (store.activeProject?.resolvedBinAssets ?? []).filter { $0.kind == .audio }

        VStack(alignment: .leading, spacing: 14) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)

            // Header
            HStack {
                Text("Audio & Voice-Over")
                    .font(ClypraFont.sans(16, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button {
                    if recorder.isRecording {
                        recorder.stopAndDiscard()
                        store.isRecordingVoiceOver = false
                    }
                    store.activeSheet = nil
                } label: {
                    ClypraIcon(name: .close, size: 14)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 32, height: 32)
                        .background(p.isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }

            // Section 1: Real Audio File Importer
            Button {
                showAudioImporter = true
            } label: {
                HStack(spacing: 12) {
                    ClypraIcon(name: .audioTab, size: 19)
                        .foregroundColor(p.accentPrimary)
                        .frame(width: 40, height: 40)
                        .background(p.accentPrimary.opacity(0.16))
                        .clipShape(RoundedRectangle(cornerRadius: 11))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Import Audio")
                            .font(ClypraFont.sans(14, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                        Text("MP3, WAV, M4A, AAC or FLAC")
                            .font(ClypraFont.sans(11.5))
                            .foregroundColor(p.textMuted)
                    }
                    Spacer()
                    Text("Browse")
                        .font(ClypraFont.sans(12.5, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                }
                .padding(14)
                .background(p.surfaceRaised)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.borderDefault.opacity(0.6), lineWidth: 0.75))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }
            .buttonStyle(.plain)
            .disabled(recorder.isRecording)

            // Section 2: Real Microphone Voice-Over Recorder
            VStack(spacing: 12) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(recorder.isRecording ? p.danger : p.textMuted.opacity(0.45))
                        .frame(width: 8, height: 8)
                    Text(recorder.isRecording ? "Recording Voice-Over" : "Voice-Over Recorder")
                        .font(ClypraFont.sans(13.5, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                    Spacer()
                    Text(formatTenths(recorder.elapsedSec))
                        .font(ClypraFont.mono(12))
                        .foregroundColor(recorder.isRecording ? p.danger : p.textMuted)
                }

                // Live 16-bar mic level meter
                HStack(spacing: 0) {
                    ForEach(0..<levelHistory.count, id: \.self) { idx in
                        Capsule()
                            .fill(recorder.isRecording ? p.danger : p.textMuted.opacity(0.35))
                            .frame(width: 4, height: max(4, 24 * (recorder.isRecording ? levelHistory[idx] : 0.16)))
                            .animation(.easeOut(duration: 0.08), value: levelHistory[idx])
                        if idx < levelHistory.count - 1 { Spacer(minLength: 2) }
                    }
                }
                .padding(.horizontal, 10)
                .frame(height: 34)
                .background(p.isDark ? Color.black.opacity(0.22) : Color.black.opacity(0.06))
                .clipShape(RoundedRectangle(cornerRadius: 10))

                if recorder.permissionState == .denied {
                    HStack(spacing: 8) {
                        Image(systemName: "mic.slash.fill").foregroundColor(p.warning)
                        Text("Microphone access denied. Enable it in Settings.")
                            .font(ClypraFont.sans(11.5))
                            .foregroundColor(p.warning)
                        Spacer()
                        Button("Settings") {
                            if let url = URL(string: UIApplication.openSettingsURLString) {
                                UIApplication.shared.open(url)
                            }
                        }
                        .font(ClypraFont.sans(12, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                    }
                }

                if recorder.isRecording {
                    HStack(spacing: 10) {
                        Button {
                            recorder.stopAndDiscard()
                            store.isRecordingVoiceOver = false
                        } label: {
                            Text("Discard")
                                .font(ClypraFont.sans(13.5, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                                .frame(maxWidth: .infinity)
                                .frame(height: 46)
                                .background(p.surfaceCard)
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.borderDefault, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        Button {
                            store.isRecordingVoiceOver = false
                            if let saved = recorder.stopAndSave() {
                                store.addVoiceOverClip(
                                    durationSec: saved.durationSec,
                                    filePath: saved.filePath,
                                    label: "Voice-Over \(store.formatTimecode(saved.durationSec))"
                                )
                                store.showToast("Added voice-over (\(store.formatTimecode(saved.durationSec)))")
                                store.activeSheet = nil
                            } else {
                                store.showToast("Recording too short — hold longer")
                            }
                        } label: {
                            Text("Stop & Add")
                                .font(ClypraFont.sans(13.5, weight: .bold))
                                .foregroundColor(.white)
                                .frame(maxWidth: .infinity)
                                .frame(height: 46)
                                .background(p.danger)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                    }
                } else {
                    Button {
                        store.isPlaying = false
                        Task {
                            let ok: Bool
                            if recorder.permissionState == .granted {
                                ok = true
                            } else {
                                ok = await recorder.requestPermission()
                            }
                            if ok {
                                levelHistory = Array(repeating: 0.14, count: 16)
                                if recorder.start() {
                                    store.isRecordingVoiceOver = true
                                } else {
                                    store.showToast("Couldn't start microphone recording")
                                }
                            } else {
                                store.showToast("Microphone permission required")
                            }
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "mic.fill").font(.system(size: 15, weight: .semibold))
                            Text("Record Voice-Over").font(ClypraFont.sans(13.5, weight: .bold))
                        }
                        .foregroundColor(p.accentOnPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 46)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(14)
            .background(p.surfaceRaised)
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(recorder.isRecording ? p.danger.opacity(0.7) : p.borderDefault.opacity(0.6), lineWidth: recorder.isRecording ? 1.25 : 0.75)
            )
            .clipShape(RoundedRectangle(cornerRadius: 16))

            // Section 3: Selected Clip Audio Mix (Volume, Fade In, Fade Out, Pan)
            if let sel = store.selectedClip, sel.kind == .audio || sel.kind == .video {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("CLIP AUDIO MIX")
                            .font(ClypraFont.sans(10.5, weight: .semibold))
                            .tracking(0.6)
                            .foregroundColor(p.textMuted)
                        Spacer()
                        Button("Reset") {
                            store.updateSelectedAudioProps(volume: 1.0, fadeInSec: 0, fadeOutSec: 0, pan: 0)
                        }
                        .font(ClypraFont.sans(11.5, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                    }
                    audioMixRow(label: "Volume", value: "\(Int((sel.volume * 100).rounded()))%", p: p) {
                        Slider(value: Binding(
                            get: { Double(sel.volume) },
                            set: { store.updateSelectedAudioProps(volume: Float($0), recordHistory: false) }
                        ), in: 0...1.5, onEditingChanged: { editing in
                            if editing { store.beginHistoryGesture() } else { store.commitHistoryGesture("Audio Volume") }
                        }).tint(p.accentPrimary)
                    }
                    audioMixRow(label: "Fade In", value: String(format: "%.1fs", sel.fadeInSec ?? 0), p: p) {
                        Slider(value: Binding(
                            get: { Double(sel.fadeInSec ?? 0) },
                            set: { store.updateSelectedAudioProps(fadeInSec: Float($0), recordHistory: false) }
                        ), in: 0...min(5.0, max(0.5, sel.durationSec)), onEditingChanged: { editing in
                            if editing { store.beginHistoryGesture() } else { store.commitHistoryGesture("Audio Fade In") }
                        }).tint(p.accentPrimary)
                    }
                    audioMixRow(label: "Fade Out", value: String(format: "%.1fs", sel.fadeOutSec ?? 0), p: p) {
                        Slider(value: Binding(
                            get: { Double(sel.fadeOutSec ?? 0) },
                            set: { store.updateSelectedAudioProps(fadeOutSec: Float($0), recordHistory: false) }
                        ), in: 0...min(5.0, max(0.5, sel.durationSec)), onEditingChanged: { editing in
                            if editing { store.beginHistoryGesture() } else { store.commitHistoryGesture("Audio Fade Out") }
                        }).tint(p.accentPrimary)
                    }
                    let panVal = sel.pan ?? 0
                    let panLbl = abs(panVal) < 0.05 ? "Center" : (panVal < 0 ? String(format: "L %d%%", Int(abs(panVal) * 100)) : String(format: "R %d%%", Int(panVal * 100)))
                    audioMixRow(label: "Pan", value: panLbl, p: p) {
                        Slider(value: Binding(
                            get: { Double(panVal) },
                            set: { store.updateSelectedAudioProps(pan: Float($0), recordHistory: false) }
                        ), in: -1...1, onEditingChanged: { editing in
                            if editing { store.beginHistoryGesture() } else { store.commitHistoryGesture("Audio Pan") }
                        }).tint(p.accentPrimary)
                    }
                }
                .padding(14)
                .background(p.surfaceRaised)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.borderDefault.opacity(0.6), lineWidth: 0.75))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }

            // Section 4: Project Audio Assets (only real imported/recorded clips)
            if !binAudio.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Project Audio (\(binAudio.count))")
                            .font(ClypraFont.sans(11.5, weight: .semibold))
                            .foregroundColor(p.textMuted)
                        ForEach(binAudio) { item in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.name)
                                        .font(ClypraFont.sans(13, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                        .lineLimit(1)
                                    Text(store.formatTimecode(item.durationSec))
                                        .font(ClypraFont.mono(11))
                                        .foregroundColor(p.textMuted)
                                }
                                Spacer()
                                Button("Add") {
                                    store.importMediaAssets([
                                        MediaAsset(id: item.id, name: item.name, kind: .audio, durationSec: item.durationSec, aspectLabel: "Audio", colorSeedHex: item.colorSeedHex)
                                    ], asOverlay: false)
                                    store.activeSheet = nil
                                }
                                .font(ClypraFont.sans(12, weight: .bold))
                                .foregroundColor(p.accentOnPrimary)
                                .padding(.horizontal, 14)
                                .frame(height: 32)
                                .background(p.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 9))
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(p.surfaceCard)
        .presentationDetents([.height((store.selectedClip?.kind == .audio || store.selectedClip?.kind == .video) ? 620 : (binAudio.isEmpty ? 340 : 460)), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .onAppear { recorder.refreshPermissionState() }
        .onDisappear {
            if recorder.isRecording {
                recorder.stopAndDiscard()
                store.isRecordingVoiceOver = false
            }
        }
        .onChange(of: recorder.level) { _, next in
            guard recorder.isRecording else { return }
            levelHistory.removeFirst()
            levelHistory.append(CGFloat(max(0.08, min(1.0, next))))
        }
        .fileImporter(isPresented: $showAudioImporter, allowedContentTypes: [.audio], allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            var imported: [MediaAsset] = []
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
            let mediaDir = docs.appendingPathComponent("media", isDirectory: true)
            try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
            for srcURL in urls {
                let secured = srcURL.startAccessingSecurityScopedResource()
                defer { if secured { srcURL.stopAccessingSecurityScopedResource() } }
                let ext = srcURL.pathExtension.isEmpty ? "m4a" : srcURL.pathExtension.lowercased()
                let dstURL = mediaDir.appendingPathComponent("\(UUID().uuidString.prefix(12).lowercased()).\(ext)")
                do {
                    try FileManager.default.copyItem(at: srcURL, to: dstURL)
                    let dur: Double = {
                        guard let f = try? AVAudioFile(forReading: dstURL), f.processingFormat.sampleRate > 0 else { return 5.0 }
                        let secs = Double(f.length) / f.processingFormat.sampleRate
                        return (secs.isFinite && secs > 0.5) ? secs : 5.0
                    }()
                    imported.append(MediaAsset(
                        id: dstURL.path,
                        name: srcURL.lastPathComponent,
                        kind: .audio,
                        durationSec: dur,
                        aspectLabel: "Audio",
                        colorSeedHex: 0x194D42
                    ))
                } catch {
                    let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'").prefix(120)
                    ClypraEngineHost.devLog(category: "audio", level: "warn", msg: "audio_import_error", fieldsJson: "{\"reason\":\"\(safe)\"}")
                }
            }
            ClypraEngineHost.devLog(category: "audio", msg: "audio_import", fieldsJson: "{\"requested\":\(urls.count),\"imported\":\(imported.count)}")
            if !imported.isEmpty {
                store.importMediaAssets(imported, asOverlay: false)
                store.showToast("Added \(imported.count) audio clip(s)")
                store.activeSheet = nil
            } else {
                store.showToast("Unsupported audio file")
            }
        }
    }

    private func audioMixRow<C: View>(label: String, value: String, p: ClypraPalette, @ViewBuilder slider: () -> C) -> some View {
        VStack(spacing: 2) {
            HStack {
                Text(label).font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textPrimary)
                Spacer()
                Text(value).font(ClypraFont.mono(11)).foregroundColor(p.accentPrimary)
            }
            slider()
        }
    }

    private func formatTenths(_ sec: Double) -> String {
        let s = max(0, sec)
        let mins = Int(s) / 60
        let secs = Int(s) % 60
        let tenths = Int(s * 10) % 10
        return String(format: "%02d:%02d.%d", mins, secs, tenths)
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
                        temperature: 0,
                        tint: 0,
                        brightness: 0,
                        vignette: 0,
                        grainIntensity: 0,
                        effectKind: "None"
                    )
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
                        .background(p.isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }

            if target == nil {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle.fill").foregroundColor(p.accentPrimary)
                    Text("Import a video or image clip to adjust color & effects.")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textPrimary)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.accentPrimary.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 10))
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

            // Live GPU Color Adjust Sliders (zero FFmpeg decode, single undo entry per drag!)
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 6) {
                    adjustSliderRow(label: "Exposure", valueText: String(format: "%.2f EV", target?.exposure ?? 0), value: Double(target?.exposure ?? 0), range: -1.5...1.5, p: p, onChange: { store.updateSelectedColorAndEffect(exposure: Float($0), recordHistory: false) }, commitLabel: "Adjust Exposure")
                    adjustSliderRow(label: "Contrast", valueText: String(format: "%.2f", target?.contrast ?? 1), value: Double(target?.contrast ?? 1), range: 0.4...1.8, p: p, onChange: { store.updateSelectedColorAndEffect(contrast: Float($0), recordHistory: false) }, commitLabel: "Adjust Contrast")
                    adjustSliderRow(label: "Saturation", valueText: String(format: "%.2f", target?.saturation ?? 1), value: Double(target?.saturation ?? 1), range: 0.0...2.0, p: p, onChange: { store.updateSelectedColorAndEffect(saturation: Float($0), recordHistory: false) }, commitLabel: "Adjust Saturation")
                    adjustSliderRow(label: "Brightness", valueText: String(format: "%+.2f", target?.brightness ?? 0), value: Double(target?.brightness ?? 0), range: -1.0...1.0, p: p, onChange: { store.updateSelectedColorAndEffect(brightness: Float($0), recordHistory: false) }, commitLabel: "Adjust Brightness")
                    adjustSliderRow(label: "Temperature", valueText: String(format: "%+.2f", target?.temperature ?? 0), value: Double(target?.temperature ?? 0), range: -1.0...1.0, p: p, onChange: { store.updateSelectedColorAndEffect(temperature: Float($0), recordHistory: false) }, commitLabel: "Adjust Temperature")
                    adjustSliderRow(label: "Tint", valueText: String(format: "%+.2f", target?.tint ?? 0), value: Double(target?.tint ?? 0), range: -1.0...1.0, p: p, onChange: { store.updateSelectedColorAndEffect(tint: Float($0), recordHistory: false) }, commitLabel: "Adjust Tint")
                    adjustSliderRow(label: "Vignette", valueText: String(format: "%d%%", Int(((target?.vignette ?? 0) * 100).rounded())), value: Double(target?.vignette ?? 0), range: 0.0...1.0, p: p, onChange: { store.updateSelectedColorAndEffect(vignette: Float($0), recordHistory: false) }, commitLabel: "Adjust Vignette")
                    adjustSliderRow(label: "Grain", valueText: String(format: "%d%%", Int(((target?.grainIntensity ?? 0) * 100).rounded())), value: Double(target?.grainIntensity ?? 0), range: 0.0...1.0, p: p, onChange: { store.updateSelectedColorAndEffect(grainIntensity: Float($0), recordHistory: false) }, commitLabel: "Adjust Grain")
                }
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
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(p.surfaceCard)
        .presentationDetents([.height(500), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }

    private func adjustSliderRow(
        label: String,
        valueText: String,
        value: Double,
        range: ClosedRange<Double>,
        p: ClypraPalette,
        onChange: @escaping (Double) -> Void,
        commitLabel: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(label).font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textMuted)
                Spacer()
                Text(valueText).font(ClypraFont.mono(11)).foregroundColor(p.accentPrimary)
            }
            Slider(
                value: Binding(get: { value }, set: onChange),
                in: range,
                onEditingChanged: { editing in
                    if editing { store.beginHistoryGesture() } else { store.commitHistoryGesture(commitLabel) }
                }
            ).tint(p.accentPrimary)
        }
    }
}
