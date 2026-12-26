import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

enum HomeTab: String, CaseIterable { case edit, templates, projects, capture, settings }
enum EditorSheet: String, Identifiable {
    case mediaPicker, text, captions, audio, filters, filtersEffects, transform, catalog, history, exportSettings, sendToDesktop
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
    @Published var themeTransitionStyle: ThemeTransitionStyle = .random
    @Published var lastPlayedThemeTransition: ThemeTransitionStyle? = nil
    @Published var themeTransitionTrigger: Int = 0
    var pendingDarkTheme: Bool? = nil
    var themeTransitionOrigin: CGPoint = .zero
    @Published var splashReplayTrigger: Int = 0

    let catalogRepo = CatalogRepository()
    let engineBridge = ClypraEngineBridge()
    @Published var defaultAspect: String = "9:16"
    @Published var defaultFps: Int = 30
    @Published var previewQuality: String = "High"
    @Published var proxyEditingEnabled: Bool = false
    @Published var autoSaveEnabled: Bool = true
    @Published var scenario = DebugScenario()
    @Published var homeTab: HomeTab = .edit
    @Published var showSpotlightSearch: Bool = false
    var spotlightOrigin: CGPoint = .zero
    @Published var recentSearches: [String] = ["Glow", "Captions", "Weekend"]
    @Published var projects: [Project] = DummyFixtures.initialProjects()
    @Published var searchQuery: String = ""
    @Published var crashDraftDismissed: Bool = false

    func toggleTheme(targetDark: Bool? = nil, origin: CGPoint = .zero) {
        let next = targetDark ?? !darkTheme
        guard next != darkTheme else { return }
        pendingDarkTheme = next
        themeTransitionOrigin = origin
        themeTransitionTrigger += 1
    }

    func openSpotlight(origin: CGPoint = .zero) {
        spotlightOrigin = origin
        showSpotlightSearch = true
    }

    func recordSearchQuery(_ q: String) {
        let clean = q.trimmingCharacters(in: .whitespaces)
        guard !clean.isEmpty else { return }
        recentSearches = ([clean] + recentSearches.filter { $0.caseInsensitiveCompare(clean) != .orderedSame }).prefix(6).map { $0 }
    }

    @Published var activeProjectId: String? = nil
    @Published var playheadSec: Double = 0.0
    @Published var isPlaying: Bool = false
    @Published var isFullscreen: Bool = false
    @Published var selectedClipId: String? = nil
    @Published var isOverlayToolbarOpen: Bool = false
    @Published var pendingImportAsOverlay: Bool = false
    @Published var pixelsPerSecond: CGFloat = 72
    @Published var activeSheet: EditorSheet? = nil
    @Published var activeCatalogKind: CatalogKind = .sticker
    @Published var catalogRevision: Int = 0
    @Published var isFetchingCatalog: Bool = false
    @Published var isComparingOriginal: Bool = false
    @Published var favoriteFilterIds: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "clypra.favFilters") ?? [])
    @Published var sourceRangeAsset: ProjectMediaAsset? = nil
    @Published var showDebugMenu: Bool = false
    @Published var showNewProjectSheet: Bool = false
    @Published var projectMenuTarget: Project? = nil
    @Published var deleteProjectConfirmTarget: Project? = nil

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

    func syncSeqWithLoadedProjects(_ loaded: [Project]) {
        let ids = loaded.flatMap { p in
            [p.id] + p.tracks.map { $0.id } + p.clips.map { $0.id } + p.clips.flatMap { $0.keyframes.map { $0.id } }
        }
        let maxFound = ids.compactMap { id in
            id.split(separator: "-").last.flatMap { Int($0) }
        }.max() ?? 100
        if maxFound >= seq { seq = maxFound + 1 }
    }

    func createProject(name: String, aspectRatio: String, openPickerAfter: Bool) {
        let (w, h): (Int, Int) = {
            switch aspectRatio {
            case "16:9": return (1920, 1080)
            case "1:1": return (1080, 1080)
            case "21:9": return (2520, 1080)
            default: return (1080, 1920)
            }
        }()
        let uniqueId = "proj-\(UUID().uuidString.prefix(8).lowercased())"
        let p = Project(
            id: uniqueId, name: name.isEmpty ? "Untitled Project" : name,
            aspectRatio: aspectRatio, width: w, height: h, fps: defaultFps,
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

    func saveAssetsToBin(_ assets: [MediaAsset], showConfirmation: Bool = true) {
        let valid = assets.filter { !$0.isCorrupt }
        guard !valid.isEmpty, let pid = activeProjectId else { return }
        var added = 0
        projects = projects.map { p in
            guard p.id == pid else { return p }
            var copy = p
            var existing = copy.resolvedBinAssets
            let seen = Set(existing.map { $0.id })
            for a in valid where !seen.contains(a.id) {
                existing.append(
                    ProjectMediaAsset(
                        id: a.id,
                        name: a.name,
                        kind: a.kind,
                        durationSec: max(0.3, a.durationSec),
                        aspectLabel: a.aspectLabel,
                        colorSeedHex: a.colorSeedHex,
                        isMissing: false
                    )
                )
                added += 1
            }
            copy.mediaAssets = existing
            copy.updatedAtLabel = "Just now"
            return copy
        }
        if showConfirmation {
            showToast(added > 0 ? "Saved \(added) item(s) to Project Bin" : "Already in Project Bin")
        }
    }

    func assetUsageCount(_ assetId: String) -> Int {
        activeProject?.clips.filter { $0.mediaAssetId == assetId }.count ?? 0
    }

    func renameBinAsset(_ assetId: String, newName: String) {
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let pid = activeProjectId else { return }
        projects = projects.map { p in
            guard p.id == pid else { return p }
            var copy = p
            copy.mediaAssets = copy.resolvedBinAssets.map { a in
                a.id == assetId ? ProjectMediaAsset(id: a.id, name: trimmed, kind: a.kind, durationSec: a.durationSec, aspectLabel: a.aspectLabel, colorSeedHex: a.colorSeedHex, isMissing: a.isMissing) : a
            }
            copy.updatedAtLabel = "Just now"
            return copy
        }
        showToast("Renamed to \"\(trimmed)\"")
    }

    func removeBinAsset(_ assetId: String) {
        guard let pid = activeProjectId else { return }
        projects = projects.map { p in
            guard p.id == pid else { return p }
            var copy = p
            copy.mediaAssets = copy.resolvedBinAssets.filter { $0.id != assetId }
            copy.updatedAtLabel = "Just now"
            return copy
        }
        showToast("Removed from Project Bin")
    }

    /// Adds a specific In→Out cut-out range of a Project Bin asset to the timeline
    /// (desktop `SourcePreview.tsx` parity).
    func addAssetRangeToTimeline(
        _ asset: ProjectMediaAsset,
        inSec: Double,
        outSec: Double,
        asOverlay: Bool
    ) {
        saveAssetsToBin([MediaAsset(id: asset.id, name: asset.name, kind: asset.kind, durationSec: asset.durationSec, aspectLabel: asset.aspectLabel, colorSeedHex: asset.colorSeedHex)], showConfirmation: false)
        let clampedIn = max(0, min(asset.durationSec - 0.3, inSec))
        let clampedOut = asset.kind == .image ? asset.durationSec : max(clampedIn + 0.3, min(asset.durationSec, outSec))
        let dur = max(0.3, clampedOut - clampedIn)
        executeCommand(asOverlay ? "Add Overlay Range" : "Add Range \(asset.name)") { tracks, clips in
            var newTracks = tracks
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
            let startSec = asOverlay ? playheadSec : (clips.filter { $0.trackId == targetTrack.id }.map { $0.startTimeSec + $0.durationSec }.max() ?? 0)
            seq += 1
            let kind: ClipKind = asset.kind == .audio ? .audio : (asset.kind == .image ? .image : .video)
            let clip = Clip(
                id: "c-\(seq)",
                trackId: targetTrack.id,
                mediaAssetId: asset.id,
                kind: kind,
                name: asset.name,
                startTimeSec: startSec,
                durationSec: dur,
                trimStartSec: asset.kind == .image ? 0 : clampedIn,
                mediaDurationSec: asset.durationSec,
                scale: asOverlay ? 0.55 : 1.0,
                colorSeedHex: asset.colorSeedHex,
                aspectLabel: asset.aspectLabel
            )
            selectedClipId = clip.id
            return (newTracks, clips + [clip])
        }
        sourceRangeAsset = nil
        activeSheet = nil
        isOverlayToolbarOpen = false
        haptic(1)
        showToast("Added \(formatPreciseTimecode(dur)) range")
    }

    func importMediaAssets(_ assets: [MediaAsset], asOverlay: Bool) {
        let valid = assets.filter { !$0.isCorrupt }
        guard !valid.isEmpty else {
            showToast("Unsupported or corrupted media file")
            return
        }
        saveAssetsToBin(valid, showConfirmation: false)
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
        executeCommand("Delete \(clip.name)") { tracks, clips -> ([Track], [Clip]) in
            (tracks, clips.filter { $0.id != clip.id })
        }
        selectedClipId = nil
        showToast("Clip deleted", canUndo: true)
        haptic(1)
    }

    func duplicateSelectedClip(toOverlay: Bool) {
        guard let clip = selectedClip else { return }
        executeCommand(toOverlay ? "Stack \(clip.name)" : "Duplicate \(clip.name)") { tracks, clips in
            var newTracks = tracks
            let targetTrackId: String
            if toOverlay {
                seq += 1
                let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                let created = Track(id: "t-ov-\(seq)", type: .overlay, name: "Overlay \(idx)", index: idx)
                newTracks.append(created)
                targetTrackId = created.id
            } else {
                targetTrackId = clip.trackId
            }
            let startAt = toOverlay ? clip.startTimeSec : (clips.filter { $0.trackId == clip.trackId }.map { $0.startTimeSec + $0.durationSec }.max() ?? 0)
            seq += 1
            var dup = clip
            dup = Clip(
                id: "c-\(seq)", trackId: targetTrackId, mediaAssetId: clip.mediaAssetId, kind: clip.kind,
                name: clip.name, startTimeSec: startAt, durationSec: clip.durationSec,
                trimStartSec: clip.trimStartSec, mediaDurationSec: clip.mediaDurationSec,
                speed: clip.speed, volume: clip.volume, opacity: clip.opacity,
                scale: toOverlay ? 0.55 : clip.scale, colorSeedHex: clip.colorSeedHex, aspectLabel: clip.aspectLabel
            )
            selectedClipId = dup.id
            return (newTracks, clips + [dup])
        }
    }

    func moveClip(clipId: String, newStartSec: Double, targetTrackIndex: Int) {
        guard let proj = activeProject, let clip = proj.clips.first(where: { $0.id == clipId }) else { return }
        let snapped = scenario.magneticSnapEnabled ? snapTime(newStartSec, ignoreClipId: clipId, clips: proj.clips) : max(0, newStartSec)
        executeCommand("Move \(clip.name)") { tracks, clips in
            var newTracks = tracks
            let targetTrack: Track
            if let existing = newTracks.first(where: { $0.index == targetTrackIndex }) {
                targetTrack = existing
            } else {
                seq += 1
                let created = Track(id: "t-ov-\(seq)", type: .overlay, name: "Overlay \(targetTrackIndex)", index: targetTrackIndex)
                newTracks.append(created)
                targetTrack = created
            }
            let updated = clips.map { c -> Clip in
                guard c.id == clipId else { return c }
                var copy = c
                copy.trackId = targetTrack.id
                copy.startTimeSec = snapped
                if targetTrack.type == .overlay && copy.scale >= 0.99 { copy.scale = 0.55 }
                else if targetTrack.type == .video { copy.scale = 1.0 }
                return copy
            }
            return (newTracks, updated)
        }
        haptic(1)
    }

    func trimClip(clipId: String, newStartSec: Double, newDurationSec: Double, newTrimStartSec: Double) {
        guard let clip = activeProject?.clips.first(where: { $0.id == clipId }) else { return }
        executeCommand("Trim \(clip.name)") { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.id == clipId else { return c }
                var copy = c
                copy.startTimeSec = max(0, newStartSec)
                copy.durationSec = max(0.3, newDurationSec)
                copy.trimStartSec = max(0, newTrimStartSec)
                return copy
            }
            return (tracks, updated)
        }
    }

    func cycleSelectedSpeed() {
        guard let clip = selectedClip else { return }
        let next: Float = clip.speed == 1.0 ? 1.5 : (clip.speed == 1.5 ? 2.0 : (clip.speed == 2.0 ? 0.5 : 1.0))
        executeCommand("Speed \(next)x") { tracks, clips in
            (tracks, clips.map { c in var copy = c; if c.id == clip.id { copy.speed = next }; return copy })
        }
        showToast("Speed set to \(next)x")
    }

    func toggleSelectedMute() {
        guard let clip = selectedClip else { return }
        let nextVol: Float = clip.volume > 0 ? 0 : 1
        executeCommand(nextVol == 0 ? "Mute Clip" : "Unmute Clip") { tracks, clips in
            (tracks, clips.map { c in var copy = c; if c.id == clip.id { copy.volume = nextVol }; return copy })
        }
    }

    func toggleTrackMute(trackId: String) {
        executeCommand("Toggle Track Mute") { tracks, clips in
            (tracks.map { t in var copy = t; if t.id == trackId { copy.muted.toggle() }; return copy }, clips)
        }
    }

    func toggleTrackLock(trackId: String) {
        executeCommand("Toggle Track Lock") { tracks, clips in
            (tracks.map { t in var copy = t; if t.id == trackId { copy.locked.toggle() }; return copy }, clips)
        }
    }

    func toggleKeyframeAtPlayhead() {
        guard let clip = selectedClip else { return }
        let offset = max(0, min(clip.durationSec, playheadSec - clip.startTimeSec))
        let existing = clip.keyframes.first { abs($0.timeOffsetSec - offset) < 0.15 }
        executeCommand(existing != nil ? "Remove Keyframe" : "Add Keyframe") { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.id == clip.id else { return c }
                var copy = c
                if let ex = existing {
                    copy.keyframes.removeAll { $0.id == ex.id }
                } else {
                    seq += 1
                    copy.keyframes.append(Keyframe(id: "kf-\(seq)", timeOffsetSec: offset, property: "scale", value: c.scale))
                }
                return copy
            }
            return (tracks, updated)
        }
        showToast(existing != nil ? "Keyframe removed" : "Keyframe added")
    }

    func addVoiceOverClip(durationSec: Double) {
        let dur = max(1.0, durationSec)
        executeCommand("Record Voice-Over") { tracks, clips in
            var newTracks = tracks
            let track: Track
            if let existing = newTracks.first(where: { $0.type == .audio }) {
                track = existing
            } else {
                seq += 1
                let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                let created = Track(id: "t-aud-\(seq)", type: .audio, name: "Audio", index: idx)
                newTracks.append(created)
                track = created
            }
            seq += 1
            let clip = Clip(
                id: "c-\(seq)", trackId: track.id, mediaAssetId: nil, kind: .audio,
                name: "Voice-Over \(formatTimecode(dur))", startTimeSec: playheadSec,
                durationSec: dur, mediaDurationSec: dur, colorSeedHex: 0x194D42
            )
            selectedClipId = clip.id
            return (newTracks, clips + [clip])
        }
    }

    func duplicateProject(_ project: Project) {
        let copy = project
        let dup = Project(
            id: "proj-\(UUID().uuidString.prefix(8).lowercased())", name: "\(project.name) (Copy)", aspectRatio: project.aspectRatio,
            width: project.width, height: project.height, fps: project.fps,
            tracks: copy.tracks, clips: copy.clips, updatedAtLabel: "Just now", hasCrashDraft: false
        )
        projects.insert(dup, at: 0)
        ClypraEngineHost.devLog(category: "project", msg: "project_duplicated", fieldsJson: "{\"id\":\"\(dup.id)\"}")
        showToast("Duplicated \"\(project.name)\"")
    }

    func deleteProject(_ project: Project) {
        projects.removeAll { $0.id == project.id }
        if activeProjectId == project.id {
            closeEditor()
        }
        deleteProjectConfirmTarget = nil
        ProjectPersistence.save(PersistedAppState(
            version: 1,
            darkTheme: darkTheme,
            defaultAspect: defaultAspect,
            defaultFps: defaultFps,
            previewQuality: previewQuality,
            proxyEditingEnabled: proxyEditingEnabled,
            autoSaveEnabled: autoSaveEnabled,
            projects: projects
        ))
        ClypraEngineHost.devLog(category: "project", msg: "project_deleted", fieldsJson: "{\"id\":\"\(project.id)\",\"remaining\":\(projects.count)}")
        showToast("Deleted \"\(project.name)\"")
    }

    func snapTime(_ candidateSec: Double, ignoreClipId: String, clips: [Clip]) -> Double {
        let threshold = 10.0 / Double(max(12, pixelsPerSecond))
        var best = max(0, candidateSec)
        var bestDist = threshold
        if abs(candidateSec) < bestDist { best = 0; bestDist = abs(candidateSec) }
        if abs(candidateSec - playheadSec) < bestDist { best = playheadSec; bestDist = abs(candidateSec - playheadSec) }
        for c in clips where c.id != ignoreClipId {
            if abs(candidateSec - c.startTimeSec) < bestDist { best = c.startTimeSec; bestDist = abs(candidateSec - c.startTimeSec) }
            let end = c.startTimeSec + c.durationSec
            if abs(candidateSec - end) < bestDist { best = end; bestDist = abs(candidateSec - end) }
        }
        return best
    }

    func formatPreciseTimecode(_ sec: Double) -> String {
        let totalMs = max(0, Int(sec * 1000.0))
        let mins = totalMs / 60000
        let secs = (totalMs % 60000) / 1000
        let frames = ((totalMs % 1000) * 30) / 1000
        return String(format: "%02d:%02d.%02d", mins, secs, frames)
    }

    func upsertStyledTextClip(
        editingClipId: String? = nil,
        text: String,
        subtitle: String = "",
        styleLabel: String = "Plain",
        colorHex: UInt32 = 0xFFFFFF,
        bgEnabled: Bool = false,
        fontSize: Float = 22,
        align: String = "center",
        effectStyle: String = "none",
        templateId: String? = nil,
        revisionId: String? = nil,
        contentHash: String? = nil
    ) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if let cid = editingClipId, activeProject?.clips.contains(where: { $0.id == cid }) == true {
            executeCommand("Edit Text") { tracks, clips in
                let updated = clips.map { c -> Clip in
                    guard c.id == cid else { return c }
                    var copy = c
                    copy.name = trimmed
                    copy.textContent = trimmed
                    copy.textSubtitle = subtitle
                    copy.textStyle = styleLabel
                    copy.textColorHex = colorHex
                    copy.textBgEnabled = bgEnabled
                    copy.textFontSize = fontSize
                    copy.textAlign = align
                    copy.textEffectStyle = effectStyle
                    copy.textTemplateId = templateId
                    if let r = revisionId { copy.catalogRevisionId = r }
                    if let h = contentHash { copy.catalogContentHash = h }
                    return copy
                }
                return (tracks, updated)
            }
            activeSheet = nil
            haptic(1)
            showToast("Updated text")
            return
        }
        executeCommand(templateId != nil ? "Add Text Template" : "Add Text") { tracks, clips in
            var newTracks = tracks
            let track: Track
            if let existing = newTracks.first(where: { $0.type == .text }) {
                track = existing
            } else {
                seq += 1
                let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                let created = Track(id: "t-tx-\(seq)", type: .text, name: "Text", index: idx)
                newTracks.append(created)
                track = created
            }
            seq += 1
            let clip = Clip(
                id: "c-\(seq)", trackId: track.id, mediaAssetId: nil, kind: .text,
                name: trimmed, startTimeSec: playheadSec, durationSec: 3.5, mediaDurationSec: 3.5,
                colorSeedHex: templateId != nil ? 0x254E70 : 0x5C3D1E,
                textContent: trimmed, textStyle: styleLabel,
                textColorHex: colorHex, textBgEnabled: bgEnabled, textFontSize: fontSize,
                textAlign: align, textEffectStyle: effectStyle, textSubtitle: subtitle,
                textTemplateId: templateId, catalogRevisionId: revisionId, catalogContentHash: contentHash
            )
            selectedClipId = clip.id
            return (newTracks, clips + [clip])
        }
        activeSheet = nil
        haptic(1)
        showToast(templateId != nil ? "Added template" : "Added text")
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

    func fetchCatalog(_ kind: CatalogKind) -> CatalogFetchResult {
        catalogRepo.fetch(kind, isOnline: scenario.isOnline)
    }

    func refreshCatalog(_ kind: CatalogKind, force: Bool = false) async {
        guard scenario.isOnline, RemoteCatalogClient.supportsLiveApi(kind: kind) else { return }
        if !force && catalogRepo.hasRemote(kind) { return }
        isFetchingCatalog = true
        defer { isFetchingCatalog = false }
        if let remote = await RemoteCatalogClient.fetchRemote(kind: kind), !remote.isEmpty {
            catalogRepo.mergeRemote(kind, items: remote)
            catalogRevision += 1
        }
    }

    func applyCatalogItem(_ item: CatalogItem) {
        catalogRepo.markCached(item)
        switch item.kind {
        case .filter:
            if let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image }) {
                executeCommand("Filter \(item.title)") { tracks, clips in
                    (tracks, clips.map { c in var copy = c; if c.id == target.id { copy.filterPreset = item.title; copy.catalogRevisionId = item.revisionId; copy.catalogContentHash = item.contentHash }; return copy })
                }
            }
            showToast("Applied filter: \(item.title) (\(item.revisionId))")
        case .videoEffect:
            if let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image }) {
                executeCommand("Effect \(item.title)") { tracks, clips in
                    (tracks, clips.map { c in var copy = c; if c.id == target.id { copy.effectKind = item.title; copy.catalogRevisionId = item.revisionId; copy.catalogContentHash = item.contentHash }; return copy })
                }
            }
            showToast("Applied effect: \(item.title) (\(item.revisionId))")
        case .transition:
            if let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video }) {
                executeCommand("Transition \(item.title)") { tracks, clips in
                    (tracks, clips.map { c in var copy = c; if c.id == target.id { copy.transitionAfter = item.title; copy.catalogRevisionId = item.revisionId; copy.catalogContentHash = item.contentHash }; return copy })
                }
            }
            showToast("Transition: \(item.title)")
        case .textEffect, .textTemplate, .captionStyle:
            addTextOrCaption(item.title, style: item.category, isCaption: item.kind == .captionStyle)
        case .sticker:
            addTextOrCaption("★ \(item.title)", style: "Sticker", isCaption: false)
        case .audio:
            importMediaAssets([MediaAsset(id: item.id, name: item.title, kind: .audio, durationSec: item.durationSec ?? 15, aspectLabel: "Audio", colorSeedHex: item.colorSeedHex)], asOverlay: false)
        case .stockClip:
            importMediaAssets([MediaAsset(id: item.id, name: item.title, kind: .video, durationSec: item.durationSec ?? 6, aspectLabel: "16:9", colorSeedHex: item.colorSeedHex)], asOverlay: false)
        case .textAnimation, .mediaAnimation:
            showToast("Applied animation: \(item.title) (\(item.revisionId))")
        }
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
                if let v = offsetX { copy.offsetX = v.isFinite ? max(-4.0, min(4.0, v)) : copy.offsetX }
                if let v = offsetY { copy.offsetY = v.isFinite ? max(-4.0, min(4.0, v)) : copy.offsetY }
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

    func toggleFavoriteFilter(_ id: String) {
        if favoriteFilterIds.contains(id) {
            favoriteFilterIds.remove(id)
        } else {
            favoriteFilterIds.insert(id)
        }
        UserDefaults.standard.set(Array(favoriteFilterIds), forKey: "clypra.favFilters")
        haptic(0)
    }

    func updateSelectedColorAndEffect(
        filterPreset: String? = nil,
        filterIntensity: Float? = nil,
        exposure: Float? = nil,
        contrast: Float? = nil,
        saturation: Float? = nil,
        effectKind: String? = nil,
        recordHistory: Bool = true
    ) {
        let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image })
        guard let target else { return }
        if recordHistory {
            executeCommand("Adjust Color/Effects") { tracks, clips in
                let updated = clips.map { c -> Clip in
                    guard c.id == target.id else { return c }
                    var copy = c
                    if let v = filterPreset { copy.filterPreset = v }
                    if let v = filterIntensity { copy.filterIntensity = max(0, min(1, v)) }
                    if let v = exposure { copy.exposure = v }
                    if let v = contrast { copy.contrast = v }
                    if let v = saturation { copy.saturation = v }
                    if let v = effectKind { copy.effectKind = v }
                    return copy
                }
                return (tracks, updated)
            }
        } else {
            // Live scrub update (no undo spam per slider tick)
            guard let pid = activeProjectId else { return }
            projects = projects.map { p in
                guard p.id == pid else { return p }
                var next = p
                next.clips = p.clips.map { c in
                    guard c.id == target.id else { return c }
                    var copy = c
                    if let v = filterPreset { copy.filterPreset = v }
                    if let v = filterIntensity { copy.filterIntensity = max(0, min(1, v)) }
                    if let v = exposure { copy.exposure = v }
                    if let v = contrast { copy.contrast = v }
                    if let v = saturation { copy.saturation = v }
                    if let v = effectKind { copy.effectKind = v }
                    return copy
                }
                return next
            }
        }
    }

    /// Mirrors desktop `refitClipsForCanvasChange`: switches project aspect ratio,
    /// scales clip offsets proportionally, and lets Rust re-conform every clip
    /// using its stored `fitMode`.
    func cycleProjectAspectRatio() {
        guard let current = activeProject else { return }
        let order = ["9:16", "16:9", "1:1", "21:9"]
        let idx = order.firstIndex(of: current.aspectRatio) ?? 0
        let nextRatio = order[(idx + 1) % order.count]
        let dims: (Int, Int) = switch nextRatio {
        case "16:9": (1920, 1080)
        case "1:1": (1080, 1080)
        case "21:9": (2520, 1080)
        default: (1080, 1920)
        }
        let scaleX = Float(current.width) / Float(dims.0)
        let scaleY = Float(current.height) / Float(dims.1)
        projects = projects.map { p in
            guard p.id == current.id else { return p }
            var next = p
            next.aspectRatio = nextRatio
            next.width = dims.0
            next.height = dims.1
            next.updatedAtLabel = "Just now"
            next.clips = p.clips.map { c in
                var mc = c
                mc.offsetX = max(-4.0, min(4.0, c.offsetX * scaleX))
                mc.offsetY = max(-4.0, min(4.0, c.offsetY * scaleY))
                return mc
            }
            return next
        }
        ClypraEngineHost.devLog(
            category: "conform",
            msg: "canvas_aspect_changed",
            fieldsJson: "{\"from\":\"\(current.aspectRatio)\",\"to\":\"\(nextRatio)\",\"w\":\(dims.0),\"h\":\(dims.1),\"clips\":\(current.clips.count)}"
        )
        showToast("Canvas \(nextRatio) (\(dims.0)×\(dims.1))")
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
