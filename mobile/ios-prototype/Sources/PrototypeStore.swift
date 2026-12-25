import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

enum HomeTab: String, CaseIterable { case projects, capture, settings }
enum EditorSheet: String, Identifiable {
    case mediaPicker, text, captions, audio, filtersEffects, transform, history, exportSettings, sendToDesktop
    var id: String { rawValue }
}
enum ExportStage { case idle, running, complete, failed }
enum TransferStage { case idle, scanning, waitingApproval, transferring, complete, offline }

struct ToastMessage: Identifiable {
    let id = UUID()
    let text: String
    let canUndo: Bool
}

@MainActor
final class PrototypeStore: ObservableObject {
    @Published var darkTheme: Bool = true
    @Published var defaultAspect: String = "9:16"
    @Published var scenario = DebugScenario()
    @Published var homeTab: HomeTab = .projects
    @Published var projects: [Project] = DummyFixtures.initialProjects()
    @Published var searchQuery: String = ""
    @Published var crashDraftDismissed: Bool = false

    @Published var activeProjectId: String? = nil
    @Published var playheadSec: Double = 0.0
    @Published var isPlaying: Bool = false
    @Published var isFullscreen: Bool = false
    @Published var selectedClipId: String? = nil
    @Published var isOverlayToolbarOpen: Bool = false
    @Published var pendingImportAsOverlay: Bool = false
    @Published var pixelsPerSecond: CGFloat = 72
    @Published var activeSheet: EditorSheet? = nil
    @Published var showDebugMenu: Bool = false
    @Published var showNewProjectSheet: Bool = false

    @Published var history: [EditCommand] = []
    @Published var historyCursor: Int = -1

    @Published var exportConfig = ExportConfig()
    @Published var exportStage: ExportStage = .idle
    @Published var exportProgress: Double = 0.0
    @Published var exportFailureReason: String = ""

    @Published var transferStage: TransferStage = .idle
    @Published var transferProgress: Double = 0.0
    @Published var isRecordingVoiceOver: Bool = false
    @Published var toast: ToastMessage? = nil

    private var seq = 100

    var palette: ClypraPalette { darkTheme ? .dark : .light }
    var activeProject: Project? { projects.first { $0.id == activeProjectId } }
    var selectedClip: Clip? { activeProject?.clips.first { $0.id == selectedClipId } }
    var canUndo: Bool { historyCursor >= 0 }
    var canRedo: Bool { historyCursor < history.count - 1 }

    func haptic(_ style: Int = 0) {
        guard scenario.hapticsEnabled else { return }
        #if canImport(UIKit)
        let gen = UIImpactFeedbackGenerator(style: style == 0 ? .light : .medium)
        gen.impactOccurred()
        #endif
    }

    func showToast(_ text: String, canUndo: Bool = false) {
        toast = ToastMessage(text: text, canUndo: canUndo)
    }

    func openProject(_ id: String) {
        activeProjectId = id
        playheadSec = 0
        isPlaying = false
        isFullscreen = false
        selectedClipId = nil
        isOverlayToolbarOpen = false
        activeSheet = nil
        exportStage = .idle
        history = []
        historyCursor = -1
    }

    func closeEditor() {
        isPlaying = false
        activeProjectId = nil
        activeSheet = nil
        exportStage = .idle
    }

    func createProject(name: String, aspectRatio: String, openPickerAfter: Bool) {
        let (w, h) = aspectRatio == "16:9" ? (1920, 1080) : (aspectRatio == "1:1" ? (1080, 1080) : (1080, 1920))
        seq += 1
        let p = Project(
            id: "proj-\(seq)", name: name.isEmpty ? "Untitled Project" : name,
            aspectRatio: aspectRatio, width: w, height: h,
            tracks: [Track(id: "t-v0", type: .video, name: "Main Video", index: 0)],
            clips: [], updatedAtLabel: "Just now"
        )
        projects.insert(p, at: 0)
        showNewProjectSheet = false
        openProject(p.id)
        if openPickerAfter {
            pendingImportAsOverlay = false
            activeSheet = .mediaPicker
        }
    }

    func executeCommand(_ label: String, mutate: ([Track], [Clip]) -> ([Track], [Clip])) {
        guard let proj = activeProject else { return }
        let (afterTracks, afterClips) = mutate(proj.tracks, proj.clips)
        seq += 1
        let cmd = EditCommand(
            id: "cmd-\(seq)", label: label, timestampLabel: formatTimecode(playheadSec),
            beforeTracks: proj.tracks, beforeClips: proj.clips,
            afterTracks: afterTracks, afterClips: afterClips
        )
        if historyCursor >= 0 {
            history = Array(history.prefix(historyCursor + 1))
        } else {
            history = []
        }
        history.append(cmd)
        historyCursor = history.count - 1
        updateActiveProject(tracks: afterTracks, clips: afterClips)
    }

    func undo() {
        guard canUndo else { return }
        let cmd = history[historyCursor]
        historyCursor -= 1
        updateActiveProject(tracks: cmd.beforeTracks, clips: cmd.beforeClips)
        showToast("Undid \(cmd.label)")
    }

    func redo() {
        guard canRedo else { return }
        historyCursor += 1
        let cmd = history[historyCursor]
        updateActiveProject(tracks: cmd.afterTracks, clips: cmd.afterClips)
        showToast("Redid \(cmd.label)")
    }

    private func updateActiveProject(tracks: [Track], clips: [Clip]) {
        guard let id = activeProjectId else { return }
        projects = projects.map { p in
            guard p.id == id else { return p }
            var copy = p
            copy.tracks = tracks
            copy.clips = clips
            copy.updatedAtLabel = "Just now"
            return copy
        }
        let maxEnd = clips.map { $0.startTimeSec + $0.durationSec }.max() ?? 0
        if playheadSec > maxEnd { playheadSec = maxEnd }
        if let sel = selectedClipId, !clips.contains(where: { $0.id == sel }) { selectedClipId = nil }
    }

    func importMediaAssets(_ assets: [MediaAsset], asOverlay: Bool) {
        let valid = assets.filter { !$0.isCorrupt }
        guard !valid.isEmpty else {
            showToast("Unsupported or corrupted media file")
            return
        }
        executeCommand(asOverlay ? "Add Overlay" : "Import Media") { tracks, clips in
            var newTracks = tracks
            var newClips = clips
            for asset in valid {
                let targetTrack: Track
                if asOverlay && asset.kind != .audio {
                    seq += 1
                    let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                    let created = Track(id: "t-ov-\(seq)", type: .overlay, name: "Overlay \(idx)", index: idx)
                    newTracks.append(created)
                    targetTrack = created
                } else {
                    let tType: TrackType = asset.kind == .audio ? .audio : .video
                    if let existing = newTracks.first(where: { $0.type == tType }) {
                        targetTrack = existing
                    } else {
                        seq += 1
                        let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                        let created = Track(id: "t-\(seq)", type: tType, name: tType.rawValue.capitalized, index: idx)
                        newTracks.append(created)
                        targetTrack = created
                    }
                }
                let startSec = asOverlay ? playheadSec : (newClips.filter { $0.trackId == targetTrack.id }.map { $0.startTimeSec + $0.durationSec }.max() ?? 0)
                seq += 1
                let kind: ClipKind = asset.kind == .audio ? .audio : (asset.kind == .image ? .image : .video)
                let clip = Clip(
                    id: "c-\(seq)", trackId: targetTrack.id, mediaAssetId: asset.id, kind: kind,
                    name: asset.name, startTimeSec: startSec, durationSec: asset.durationSec,
                    mediaDurationSec: asset.durationSec, scale: asOverlay ? 0.55 : 1.0,
                    colorSeedHex: asset.colorSeedHex, aspectLabel: asset.aspectLabel
                )
                newClips.append(clip)
                selectedClipId = clip.id
            }
            return (newTracks, newClips)
        }
        activeSheet = nil
        isOverlayToolbarOpen = false
    }

    func splitSelectedClip() {
        guard let clip = selectedClip else { return }
        let offset = playheadSec - clip.startTimeSec
        guard offset > 0.15 && offset < clip.durationSec - 0.15 else {
            showToast("Move playhead inside clip to split")
            return
        }
        executeCommand("Split \(clip.name)") { tracks, clips in
            var left = clip; left.durationSec = offset
            seq += 1
            var right = clip
            let rightCopy = Clip(
                id: "c-\(seq)", trackId: clip.trackId, mediaAssetId: clip.mediaAssetId, kind: clip.kind,
                name: clip.name, startTimeSec: clip.startTimeSec + offset, durationSec: clip.durationSec - offset,
                trimStartSec: clip.trimStartSec + offset, mediaDurationSec: clip.mediaDurationSec,
                speed: clip.speed, volume: clip.volume, opacity: clip.opacity, scale: clip.scale,
                colorSeedHex: clip.colorSeedHex, aspectLabel: clip.aspectLabel
            )
            right = rightCopy
            let updated = clips.flatMap { $0.id == clip.id ? [left, right] : [$0] }
            selectedClipId = right.id
            return (tracks, updated)
        }
        haptic(1)
    }

    func deleteSelectedClip() {
        guard let clip = selectedClip else { return }
        executeCommand("Delete \(clip.name)") { tracks, clips in
            (tracks, clips.filter { $0.id != clip.id })
        }
        selectedClipId = nil
        showToast("Clip deleted", canUndo: true)
        haptic(1)
    }

    func addTextOrCaption(_ text: String, style: String, isCaption: Bool) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let tType: TrackType = isCaption ? .caption : .text
        executeCommand(isCaption ? "Add Caption" : "Add Text") { tracks, clips in
            var newTracks = tracks
            let track: Track
            if let existing = newTracks.first(where: { $0.type == tType }) {
                track = existing
            } else {
                seq += 1
                let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                let created = Track(id: "t-\(seq)", type: tType, name: isCaption ? "Captions" : "Text", index: idx)
                newTracks.append(created)
                track = created
            }
            seq += 1
            let clip = Clip(
                id: "c-\(seq)", trackId: track.id, mediaAssetId: nil, kind: isCaption ? .caption : .text,
                name: trimmed, startTimeSec: playheadSec, durationSec: 3.5, mediaDurationSec: 3.5,
                colorSeedHex: isCaption ? 0x4B2E4D : 0x5C3D1E, textContent: trimmed, textStyle: style
            )
            selectedClipId = clip.id
            return (newTracks, clips + [clip])
        }
        activeSheet = nil
    }

    func updateSelectedTransform(
        offsetX: Float? = nil,
        offsetY: Float? = nil,
        scale: Float? = nil,
        rotationDeg: Float? = nil,
        opacity: Float? = nil,
        flipX: Bool? = nil,
        flipY: Bool? = nil,
        blendMode: String? = nil,
        fitMode: String? = nil,
        label: String = "Transform Clip"
    ) {
        guard let target = selectedClip else { return }
        executeCommand(label) { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.id == target.id else { return c }
                var copy = c
                if let v = offsetX { copy.offsetX = max(-0.6, min(0.6, v)) }
                if let v = offsetY { copy.offsetY = max(-0.6, min(0.6, v)) }
                if let v = scale { copy.scale = max(0.25, min(2.5, v)) }
                if let v = rotationDeg { copy.rotationDeg = v }
                if let v = opacity { copy.opacity = max(0.0, min(1.0, v)) }
                if let v = flipX { copy.flipX = v }
                if let v = flipY { copy.flipY = v }
                if let v = blendMode { copy.blendMode = v }
                if let v = fitMode { copy.fitMode = v }
                return copy
            }
            return (tracks, updated)
        }
    }

    func resetSelectedTransform() {
        guard let target = selectedClip else { return }
        let isOverlay = activeProject?.tracks.first(where: { $0.id == target.trackId })?.type == .overlay
        updateSelectedTransform(
            offsetX: 0, offsetY: 0, scale: isOverlay ? 0.55 : 1.0, rotationDeg: 0,
            opacity: 1.0, flipX: false, flipY: false, blendMode: "Normal", fitMode: "Fit",
            label: "Reset Transform"
        )
        showToast("Transform reset")
    }

    func loadDebugFixture(_ kind: String) {
        let p = kind == "empty" ? DummyFixtures.emptyProject() : (kind == "short" ? DummyFixtures.shortProject() : DummyFixtures.longMultitrackProject())
        projects.removeAll { $0.id == p.id }
        projects.insert(p, at: 0)
        openProject(p.id)
        showDebugMenu = false
        showToast("Loaded fixture: \(p.name)")
    }

    func activeClipsAt(_ t: Double) -> [Clip] {
        guard let proj = activeProject else { return [] }
        let order = Dictionary(uniqueKeysWithValues: proj.tracks.map { ($0.id, $0.index) })
        return proj.clips.filter { c in
            t >= c.startTimeSec && (t < c.startTimeSec + c.durationSec || (proj.totalDurationSec > 0 && abs(t - proj.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - proj.totalDurationSec) < 0.05))
        }.sorted { (order[$0.trackId] ?? 0) < (order[$1.trackId] ?? 0) }
    }

    func formatTimecode(_ sec: Double) -> String {
        let s = max(0, Int(sec))
        return String(format: "%02d:%02d", s / 60, s % 60)
    }
}
