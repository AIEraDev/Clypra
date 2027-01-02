import SwiftUI
import CryptoKit
import Network
#if canImport(UIKit)
import UIKit
#endif

enum HomeTab: String, CaseIterable { case edit, templates, projects, capture, settings }
enum EditorSheet: String, Identifiable {
    case mediaPicker, text, captions, audio, filters, filtersEffects, transform, animation, catalog, history, exportSettings, sendToDesktop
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
    @Published var previousHomeTab: HomeTab = .edit
    @Published var navDirection: Int = 1
    @Published var showSpotlightSearch: Bool = false

    func navigateToHomeTab(_ next: HomeTab) {
        guard next != homeTab else { return }
        if next == .capture && homeTab != .capture {
            previousHomeTab = homeTab
        }
        let all = HomeTab.allCases
        let curIdx = all.firstIndex(of: homeTab) ?? 0
        let nextIdx = all.firstIndex(of: next) ?? 0
        navDirection = nextIdx >= curIdx ? 1 : -1
        homeTab = next
    }

    func returnFromCapture() {
        let target: HomeTab = previousHomeTab == .capture ? .edit : previousHomeTab
        navDirection = -1
        homeTab = target
    }
    var spotlightOrigin: CGPoint = .zero
    @Published var recentSearches: [String] = []
    @Published var projects: [Project] = []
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
        refreshRelativeClock()
        spotlightOrigin = origin
        showSpotlightSearch = true
    }

    func recordSearchQuery(_ q: String) {
        let clean = q.trimmingCharacters(in: .whitespaces)
        guard !clean.isEmpty else { return }
        recentSearches = ([clean] + recentSearches.filter { $0.caseInsensitiveCompare(clean) != .orderedSame }).prefix(6).map { $0 }
    }

    @Published var activeProjectId: String? = nil
    @Published var thumbnailVersion: Int = 0
    @Published var nowEpochMs: Int64 = ProjectTimestampFormatter.nowEpochMs()

    func refreshRelativeClock() {
        nowEpochMs = ProjectTimestampFormatter.nowEpochMs()
    }
    @Published var playheadSec: Double = 0.0
    @Published var isPlaying: Bool = false
    @Published var isFullscreen: Bool = false
    @Published var selectedClipId: String? = nil
    @Published var isOverlayToolbarOpen: Bool = false
    @Published var pendingImportAsOverlay: Bool = false
    @Published var rippleEditEnabled: Bool = false
    @Published var showClipActions: Bool = false
    @Published var pixelsPerSecond: CGFloat = 72
    @Published var isDeviceOnline: Bool = true
    var effectiveIsOnline: Bool { scenario.isOnline && isDeviceOnline }
    private let pathMonitor = NWPathMonitor()
    private var pathMonitorStarted = false

    func startNetworkMonitoring() {
        guard !pathMonitorStarted else { return }
        pathMonitorStarted = true
        pathMonitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor in
                self?.isDeviceOnline = online
            }
        }
        pathMonitor.start(queue: DispatchQueue(label: "com.clypra.network-monitor"))
    }

    @Published var activeSheet: EditorSheet? = nil
    @Published var activeCatalogKind: CatalogKind = .sticker
    @Published var catalogRevision: Int = 0
    @Published var isFetchingCatalog: Bool = false
    @Published var catalogFailedKinds: Set<CatalogKind> = []
    @Published var catalogFetchingKind: CatalogKind? = nil
    @Published var isComparingOriginal: Bool = false
    @Published var favoriteFilterIds: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "clypra.favFilters") ?? [])
    @Published var bookmarkedCatalogKeys: Set<String> = {
        let existing = Set(UserDefaults.standard.stringArray(forKey: "clypra.bookmarkedCatalogKeys") ?? [])
        let filters = Set(UserDefaults.standard.stringArray(forKey: "clypra.favFilters") ?? [])
        return existing.union(filters.map { "\(CatalogKind.filter.rawValue):\($0)" })
    }()
    @Published var sourceRangeAsset: ProjectMediaAsset? = nil
    @Published var pendingLongVideoImport: PendingLongVideoImport? = nil
    @Published var showDebugMenu: Bool = false
    @Published var showNewProjectSheet: Bool = false
    @Published var projectMenuTarget: Project? = nil
    @Published var deleteProjectConfirmTarget: Project? = nil

    @Published var history: [EditCommand] = []
    @Published var historyCursor: Int = -1

    @Published var exportConfig = ExportConfig()
    @Published var exportStage: ExportStage = .idle
    @Published var isExportPresented: Bool = false
    @Published var exportProgress: Double = 0.0
    @Published var exportFailureReason: String = ""
    @Published var exportFailureCode: String = ExportErrorCode.unknown.rawValue
    @Published var exportOutputUrl: URL? = nil
    @Published var exportActualBytes: Int64 = 0
    @Published var exportElapsedSec: Double = 0.0
    @Published var exportStageLabel: String = "Preparing…"
    @Published var exportStepIndex: Int = 0
    @Published var preferredSendMode: String = "project"
    @Published var preferredTextStudioTab: String? = nil

    @Published var transferStage: TransferStage = .idle
    @Published var transferProgress: Double = 0.0
    @Published var isRecordingVoiceOver: Bool = false
    @Published var isImportingSharedMedia: Bool = false
    @Published var sharedImportLabel: String = "Opening shared media…"
    @Published var skipInitialSplash: Bool = false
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

    /// Centralized 6-phase cleanup mirroring desktop `ProjectStateReset.ts` + `CacheCoordinator.resetSessionCaches()`.
    func resetAllProjectState() {
        // Phase 1: Stop active playback & audio hardware
        isPlaying = false
        AudioPlaybackEngine.shared.stop()

        // Phase 2: Clear interaction & UI state
        selectedClipId = nil
        isFullscreen = false
        isOverlayToolbarOpen = false
        isComparingOriginal = false
        activeSheet = nil
        exportStage = .idle
        isExportPresented = false
        exportConfig.customFileName = ""
        sourceRangeAsset = nil
        pendingLongVideoImport = nil
        pendingImportAsOverlay = false

        // Phase 3: Reset timeline playhead
        playheadSec = 0

        // Phase 4: Reset undo/redo history
        history = []
        historyCursor = -1

        // Phase 5: Clear ephemeral session caches (persistent caches like project_thumbs/fonts/catalog stay intact)
        ClypraEngineHost.devLog(category: "lifecycle", msg: "project_state_reset", fieldsJson: "{}")
    }

    func openProject(_ id: String) {
        resetAllProjectState()
        activeProjectId = id
    }

    func closeEditor() {
        // Capture & sync the live composited poster thumbnail FIRST while project + playhead + effect PNGs are active.
        if let proj = activeProject {
            let captureTime = playheadSec
            ProjectThumbnailService.shared.captureAndSave(project: proj, preferredTimeSec: captureTime, force: true) { [weak self] _ in
                self?.thumbnailVersion &+= 1
            }
            ProjectPersistence.save(PersistedAppState(
                darkTheme: darkTheme,
                defaultAspect: defaultAspect,
                defaultFps: defaultFps,
                previewQuality: previewQuality,
                proxyEditingEnabled: proxyEditingEnabled,
                autoSaveEnabled: autoSaveEnabled,
                projects: projects,
                magneticSnapEnabled: scenario.magneticSnapEnabled,
                hapticsEnabled: scenario.hapticsEnabled,
                reduceMotion: scenario.reduceMotion,
                isOnline: scenario.isOnline,
                themeTransitionStyle: themeTransitionStyle.rawValue
            ))
        }
        resetAllProjectState()
        activeProjectId = nil
        thumbnailVersion &+= 1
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
            case "4:5": return (1080, 1350)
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
            clips: [], updatedAtLabel: "Just now",
            updatedAtEpochMs: ProjectTimestampFormatter.nowEpochMs()
        )
        projects.insert(p, at: 0)
        showNewProjectSheet = false
        openProject(p.id)
        if openPickerAfter {
            pendingImportAsOverlay = false
            activeSheet = .mediaPicker
        }
    }

    /// Opens media shared or opened from another app directly into a newly created project in the Editor.
    @discardableResult
    func openSharedMediaAssets(_ assets: [MediaAsset], totalRequested: Int? = nil) -> Bool {
        let valid = assets.filter { !$0.isCorrupt }
        guard !valid.isEmpty else {
            showToast("Couldn't open shared media. File may be unavailable or unsupported.")
            return false
        }

        if activeProjectId != nil {
            closeEditor()
        }
        showSpotlightSearch = false
        showNewProjectSheet = false
        projectMenuTarget = nil
        deleteProjectConfirmTarget = nil
        showDebugMenu = false

        let primaryVisual = valid.first(where: { $0.kind != .audio }) ?? valid[0]
        let supportedAspects: Set<String> = ["16:9", "9:16", "4:5", "1:1", "21:9"]
        let aspect = supportedAspects.contains(primaryVisual.aspectLabel) ? primaryVisual.aspectLabel : defaultAspect
        let projectName = RealMediaImporter.suggestProjectName(primaryVisual.name, kind: primaryVisual.kind)

        createProject(name: projectName, aspectRatio: aspect, openPickerAfter: false)
        importMediaAssets(valid, asOverlay: false)
        selectedClipId = activeProject?.clips.first?.id
        playheadSec = 0.0

        let requested = totalRequested ?? assets.count
        let skipped = max(0, requested - valid.count)
        let message: String
        if valid.count == 1 && skipped == 0 {
            message = "Opened \"\(projectName)\""
        } else if skipped == 0 {
            message = "Opened \(valid.count) shared items"
        } else {
            message = "Opened \(valid.count) shared item(s) (\(skipped) skipped)"
        }
        showToast(message)

        if autoSaveEnabled {
            ProjectPersistence.save(
                PersistedAppState(
                    darkTheme: darkTheme,
                    defaultAspect: defaultAspect,
                    defaultFps: defaultFps,
                    previewQuality: previewQuality,
                    proxyEditingEnabled: proxyEditingEnabled,
                    autoSaveEnabled: autoSaveEnabled,
                    projects: projects,
                    magneticSnapEnabled: scenario.magneticSnapEnabled,
                    hapticsEnabled: scenario.hapticsEnabled,
                    reduceMotion: scenario.reduceMotion,
                    isOnline: scenario.isOnline,
                    themeTransitionStyle: themeTransitionStyle.rawValue
                )
            )
        }
        return true
    }

    private static let maxHistoryEntries = 100
    private var pendingGestureSnapshot: ([Track], [Clip])? = nil

    func beginHistoryGesture() {
        guard pendingGestureSnapshot == nil, let proj = activeProject else { return }
        pendingGestureSnapshot = (proj.tracks, proj.clips)
    }

    func commitHistoryGesture(_ label: String) {
        guard let (beforeTracks, beforeClips) = pendingGestureSnapshot else { return }
        pendingGestureSnapshot = nil
        guard let proj = activeProject else { return }
        if beforeTracks == proj.tracks && beforeClips == proj.clips { return }
        pushHistoryCommand(label, beforeTracks: beforeTracks, beforeClips: beforeClips, afterTracks: proj.tracks, afterClips: proj.clips)
    }

    /// Flushes any in-flight gesture snapshot (e.g., when a slider sheet closes mid-drag).
    func flushPendingHistoryGesture(_ label: String = "Edit Adjustment") {
        commitHistoryGesture(label)
    }

    private func pushHistoryCommand(
        _ label: String,
        beforeTracks: [Track],
        beforeClips: [Clip],
        afterTracks: [Track],
        afterClips: [Clip]
    ) {
        seq += 1
        let cmd = EditCommand(
            id: "cmd-\(seq)", label: label, timestampLabel: formatTimecode(playheadSec),
            beforeTracks: beforeTracks, beforeClips: beforeClips,
            afterTracks: afterTracks, afterClips: afterClips
        )
        if historyCursor >= 0 {
            history = Array(history.prefix(historyCursor + 1))
        } else {
            history = []
        }
        history.append(cmd)
        if history.count > Self.maxHistoryEntries {
            let overflow = history.count - Self.maxHistoryEntries
            history.removeFirst(overflow)
        }
        historyCursor = history.count - 1
    }

    func executeCommand(_ label: String, mutate: ([Track], [Clip]) -> ([Track], [Clip])) {
        guard let proj = activeProject else { return }
        let beforeTracks = proj.tracks
        let beforeClips = proj.clips
        let (afterTracks, afterClips) = mutate(beforeTracks, beforeClips)
        pendingGestureSnapshot = nil
        pushHistoryCommand(label, beforeTracks: beforeTracks, beforeClips: beforeClips, afterTracks: afterTracks, afterClips: afterClips)
        updateActiveProject(tracks: afterTracks, clips: afterClips)
    }

    func undo() {
        guard canUndo else { return }
        pendingGestureSnapshot = nil
        let cmd = history[historyCursor]
        historyCursor -= 1
        updateActiveProject(tracks: cmd.beforeTracks, clips: cmd.beforeClips)
        showToast("Undid \(cmd.label)")
    }

    func redo() {
        guard canRedo else { return }
        pendingGestureSnapshot = nil
        historyCursor += 1
        let cmd = history[historyCursor]
        updateActiveProject(tracks: cmd.afterTracks, clips: cmd.afterClips)
        showToast("Redid \(cmd.label)")
    }

    func jumpToHistory(_ index: Int) {
        guard history.indices.contains(index) else { return }
        pendingGestureSnapshot = nil
        historyCursor = index
        let cmd = history[index]
        updateActiveProject(tracks: cmd.afterTracks, clips: cmd.afterClips)
        activeSheet = nil
        showToast("Restored \"\(cmd.label)\"")
    }

    private func updateActiveProject(tracks: [Track], clips: [Clip]) {
        guard let id = activeProjectId else { return }
        projects = projects.map { p in
            guard p.id == id else { return p }
            var copy = p
            copy.tracks = tracks
            copy.clips = clips
            copy.updatedAtLabel = "Just now"
            copy.updatedAtEpochMs = ProjectTimestampFormatter.nowEpochMs()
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
                        isMissing: false,
                        hasAudio: a.hasAudio
                    )
                )
                added += 1
            }
            copy.mediaAssets = existing
            copy.updatedAtLabel = "Just now"
            copy.updatedAtEpochMs = ProjectTimestampFormatter.nowEpochMs()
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
                a.id == assetId ? ProjectMediaAsset(id: a.id, name: trimmed, kind: a.kind, durationSec: a.durationSec, aspectLabel: a.aspectLabel, colorSeedHex: a.colorSeedHex, isMissing: a.isMissing, hasAudio: a.hasAudio) : a
            }
            copy.updatedAtLabel = "Just now"
            copy.updatedAtEpochMs = ProjectTimestampFormatter.nowEpochMs()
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
            copy.updatedAtEpochMs = ProjectTimestampFormatter.nowEpochMs()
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
        saveAssetsToBin([MediaAsset(id: asset.id, name: asset.name, kind: asset.kind, durationSec: asset.durationSec, aspectLabel: asset.aspectLabel, colorSeedHex: asset.colorSeedHex, hasAudio: asset.hasAudio)], showConfirmation: false)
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
        pendingLongVideoImport = nil
        activeSheet = nil
        isOverlayToolbarOpen = false
        haptic(1)
        showToast("Added \(formatPreciseTimecode(dur)) range")
    }

    struct PendingLongVideoImport: Identifiable {
        let id = UUID().uuidString
        let asset: MediaAsset
        let asOverlay: Bool
        let remainingAssets: [MediaAsset]
        let fileSizeBytes: Int64
        let isBlockedExtreme: Bool
        let reason: String
    }

    func trimPendingLongImport() {
        guard let pending = pendingLongVideoImport else { return }
        let a = pending.asset
        pendingImportAsOverlay = pending.asOverlay
        pendingLongVideoImport = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { [weak self] in
            self?.sourceRangeAsset = ProjectMediaAsset(
                id: a.id,
                name: a.name,
                kind: a.kind,
                durationSec: max(0.3, a.durationSec),
                aspectLabel: a.aspectLabel,
                colorSeedHex: a.colorSeedHex,
                hasAudio: a.hasAudio
            )
        }
    }

    func importPendingLongImportWithProxy() {
        guard let pending = pendingLongVideoImport, !pending.isBlockedExtreme else { return }
        proxyEditingEnabled = true
        let batch = [pending.asset] + pending.remainingAssets
        let ov = pending.asOverlay
        pendingLongVideoImport = nil
        importMediaAssets(batch, asOverlay: ov, bypassLongVideoCheck: true)
        showToast("Proxy Editing ON for smooth playback")
    }

    func dismissPendingLongImport() {
        pendingLongVideoImport = nil
    }

    func importMediaAssets(_ assets: [MediaAsset], asOverlay: Bool, bypassLongVideoCheck: Bool = false) {
        let valid = assets.filter { !$0.isCorrupt }
        guard !valid.isEmpty else {
            showToast("Unsupported or corrupted media file")
            return
        }
        if !bypassLongVideoCheck {
            for (idx, candidate) in valid.enumerated() where candidate.kind == .video {
                let bytes: Int64 = candidate.id.hasPrefix("/")
                    ? Int64((try? FileManager.default.attributesOfItem(atPath: candidate.id)[.size] as? NSNumber)?.int64Value ?? 0)
                    : 0
                switch TimelineRules.evaluateVideoImport(durationSec: candidate.durationSec, fileSizeBytes: bytes) {
                case .allow:
                    continue
                case .warnLong(_, let b, let reason):
                    if idx > 0 {
                        importMediaAssets(Array(valid[..<idx]), asOverlay: asOverlay, bypassLongVideoCheck: true)
                    }
                    pendingLongVideoImport = PendingLongVideoImport(
                        asset: candidate,
                        asOverlay: asOverlay,
                        remainingAssets: Array(valid[(idx + 1)...]),
                        fileSizeBytes: b,
                        isBlockedExtreme: false,
                        reason: reason
                    )
                    return
                case .blockExtreme(_, let b, let reason):
                    if idx > 0 {
                        importMediaAssets(Array(valid[..<idx]), asOverlay: asOverlay, bypassLongVideoCheck: true)
                    }
                    pendingLongVideoImport = PendingLongVideoImport(
                        asset: candidate,
                        asOverlay: asOverlay,
                        remainingAssets: Array(valid[(idx + 1)...]),
                        fileSizeBytes: b,
                        isBlockedExtreme: true,
                        reason: reason
                    )
                    return
                }
            }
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
        guard let proj = activeProject, let clip = selectedClip else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) {
            showToast("Track is locked")
            haptic(0)
            return
        }
        let minDur = TimelineRules.minClipDuration(fps: proj.fps)
        let offset = playheadSec - clip.startTimeSec
        guard offset >= minDur && offset <= clip.durationSec - minDur else {
            showToast("Move playhead inside clip to split")
            return
        }
        let sourceOffset = offset * Double(max(0.1, clip.speed))
        executeCommand("Split \(clip.name)") { tracks, clips in
            let left = clip.copying(durationSec: offset)
            seq += 1
            let right = clip.copying(
                id: "c-\(seq)",
                startTimeSec: clip.startTimeSec + offset,
                durationSec: clip.durationSec - offset,
                trimStartSec: clip.trimStartSec + sourceOffset
            )
            let updated = clips.flatMap { $0.id == clip.id ? [left, right] : [$0] }
            selectedClipId = right.id
            return (tracks, updated)
        }
        haptic(1)
    }

    func splitAllAtPlayhead() {
        guard let proj = activeProject else { return }
        let minDur = TimelineRules.minClipDuration(fps: proj.fps)
        let targets = proj.clips.filter { c in
            !TimelineRules.isTrackLocked(c.trackId, tracks: proj.tracks) &&
            (playheadSec - c.startTimeSec) >= minDur &&
            (playheadSec - c.startTimeSec) <= c.durationSec - minDur
        }
        guard !targets.isEmpty else {
            showToast("Nothing unlocked under playhead to split")
            return
        }
        let ids = Set(targets.map { $0.id })
        executeCommand("Split All at Playhead") { tracks, clips in
            let updated = clips.flatMap { c -> [Clip] in
                guard ids.contains(c.id) else { return [c] }
                let offset = playheadSec - c.startTimeSec
                let sourceOffset = offset * Double(max(0.1, c.speed))
                let left = c.copying(durationSec: offset)
                seq += 1
                let right = c.copying(
                    id: "c-\(seq)",
                    startTimeSec: c.startTimeSec + offset,
                    durationSec: c.durationSec - offset,
                    trimStartSec: c.trimStartSec + sourceOffset
                )
                return [left, right]
            }
            return (tracks, updated)
        }
        haptic(1)
        showToast("Split \(targets.count) clip(s)")
    }

    func deleteSelectedClip() {
        guard let proj = activeProject, let clip = selectedClip else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) {
            showToast("Track is locked")
            haptic(0)
            return
        }
        let doRipple = rippleEditEnabled
        let primaryId = TimelineRules.primaryVideoTrackId(tracks: proj.tracks)
        executeCommand(doRipple ? "Ripple Delete \(clip.name)" : "Delete \(clip.name)") { tracks, clips in
            var nextClips = clips.filter { $0.id != clip.id }
            if doRipple {
                nextClips = nextClips.map { c in
                    guard c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.epsilon else { return c }
                    return c.copying(startTimeSec: max(0, c.startTimeSec - clip.durationSec))
                }
                if clip.trackId == primaryId {
                    nextClips = TimelineRules.applyMainTrackFollow(
                        tracks: tracks,
                        clips: nextClips,
                        mainTrackId: clip.trackId,
                        removedStart: clip.startTimeSec,
                        removedDuration: clip.durationSec
                    )
                }
            }
            let nextTracks = TimelineRules.pruneEmptySecondaryTracks(tracks: tracks, clips: nextClips)
            return (nextTracks, nextClips)
        }
        selectedClipId = nil
        showToast(doRipple ? "Ripple deleted" : "Clip deleted", canUndo: true)
        haptic(1)
    }

    func rippleDeleteSelectedClip() {
        guard let proj = activeProject, let clip = selectedClip else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) {
            showToast("Track is locked")
            haptic(0)
            return
        }
        let primaryId = TimelineRules.primaryVideoTrackId(tracks: proj.tracks)
        executeCommand("Ripple Delete \(clip.name)") { tracks, clips in
            var nextClips = clips.filter { $0.id != clip.id }.map { c in
                guard c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.epsilon else { return c }
                return c.copying(startTimeSec: max(0, c.startTimeSec - clip.durationSec))
            }
            if clip.trackId == primaryId {
                nextClips = TimelineRules.applyMainTrackFollow(
                    tracks: tracks,
                    clips: nextClips,
                    mainTrackId: clip.trackId,
                    removedStart: clip.startTimeSec,
                    removedDuration: clip.durationSec
                )
            }
            let nextTracks = TimelineRules.pruneEmptySecondaryTracks(tracks: tracks, clips: nextClips)
            return (nextTracks, nextClips)
        }
        selectedClipId = nil
        showToast("Ripple deleted", canUndo: true)
        haptic(1)
    }

    func duplicateSelectedClip(toOverlay: Bool) {
        guard let proj = activeProject, let clip = selectedClip else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) && !toOverlay {
            showToast("Track is locked")
            haptic(0)
            return
        }
        var createdDupId: String? = nil
        var seekToDup: Double? = nil
        executeCommand(toOverlay ? "Stack \(clip.name)" : "Duplicate \(clip.name)") { tracks, clips in
            var newTracks = tracks
            let isTextOrCaption = (clip.kind == .text || clip.kind == .caption)
            let targetTrackId: String
            let startAt: Double
            let nextOffX: Float
            let nextOffY: Float

            if toOverlay {
                if !TimelineRules.isTrackCompatible(clipKind: clip.kind, trackType: .overlay) {
                    return (tracks, clips)
                }
                seq += 1
                let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                let created = Track(id: "t-ov-\(seq)", type: .overlay, name: "Overlay \(idx)", index: idx)
                newTracks.append(created)
                targetTrackId = created.id
                startAt = clip.startTimeSec
                nextOffX = clip.offsetX + (clip.offsetX > 0.25 ? -0.05 : 0.05)
                nextOffY = clip.offsetY + (clip.offsetY > 0.25 ? -0.05 : 0.05)
            } else if isTextOrCaption {
                // Keep duplicated text/caption at the SAME timestamp on a fresh compatible layer above
                // and gently offset so both elements stay visible, distinct, and immediately editable.
                let trackType: TrackType = clip.kind == .caption ? .caption : .text
                seq += 1
                let idx = (newTracks.map { $0.index }.max() ?? 0) + 1
                let created = Track(
                    id: "\(clip.kind == .caption ? "t-cap" : "t-txt")-\(seq)",
                    type: trackType,
                    name: clip.kind == .caption ? "Captions \(idx)" : "Text \(idx)",
                    index: idx
                )
                newTracks.append(created)
                targetTrackId = created.id
                startAt = clip.startTimeSec
                nextOffX = max(-0.42, min(0.42, clip.offsetX + (clip.offsetX > 0.22 ? -0.06 : 0.06)))
                nextOffY = max(-0.42, min(0.42, clip.offsetY + (clip.offsetY > 0.22 ? -0.06 : 0.06)))
            } else {
                targetTrackId = clip.trackId
                startAt = clips.filter { $0.trackId == clip.trackId }.map { $0.startTimeSec + $0.durationSec }.max() ?? 0
                nextOffX = clip.offsetX
                nextOffY = clip.offsetY
                seekToDup = startAt
            }

            seq += 1
            let dupId = "c-\(seq)-\(UUID().uuidString.prefix(4).lowercased())"
            let freshKeyframes = clip.keyframes.map { kf in
                Keyframe(id: "kf-\(UUID().uuidString.prefix(8).lowercased())", timeOffsetSec: kf.timeOffsetSec, property: kf.property, value: kf.value)
            }
            var dup = clip.copying(
                id: dupId,
                trackId: targetTrackId,
                startTimeSec: startAt,
                scale: toOverlay ? 0.55 : clip.scale
            )
            dup.offsetX = nextOffX
            dup.offsetY = nextOffY
            dup.keyframes = freshKeyframes
            createdDupId = dup.id
            return (newTracks, clips + [dup])
        }
        if let id = createdDupId {
            selectedClipId = id
        }
        if let t = seekToDup {
            playheadSec = t
        }
        haptic(0)
    }

    func moveClip(clipId: String, newStartSec: Double, targetTrackIndex: Int) {
        guard let proj = activeProject, let clip = proj.clips.first(where: { $0.id == clipId }) else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) {
            showToast("Track is locked")
            haptic(0)
            return
        }
        let requestedTrack = proj.tracks.first(where: { $0.index == targetTrackIndex })
        let snapped = scenario.magneticSnapEnabled
            ? TimelineRules.evaluateDragSnap(
                candidateStartSec: newStartSec,
                clipDurationSec: clip.durationSec,
                ignoreClipId: clipId,
                clips: proj.clips,
                tracks: proj.tracks,
                playheadSec: playheadSec,
                sequenceEndSec: proj.totalDurationSec,
                pixelsPerSecond: Double(pixelsPerSecond),
                snapEnabled: true
            ).startTimeSec
            : max(0, newStartSec)

        executeCommand("Move \(clip.name)") { tracks, clips in
            var newTracks = tracks
            let targetTrack: Track
            if let existing = requestedTrack, !existing.locked, TimelineRules.isTrackCompatible(clipKind: clip.kind, trackType: existing.type) {
                targetTrack = existing
            } else if requestedTrack == nil && TimelineRules.isTrackCompatible(clipKind: clip.kind, trackType: .overlay) {
                seq += 1
                let ovNum = newTracks.filter { $0.type == .overlay }.count + 1
                let created = Track(id: "t-ov-\(seq)", type: .overlay, name: "Overlay \(ovNum)", index: targetTrackIndex)
                newTracks.append(created)
                targetTrack = created
            } else if let fallback = newTracks.first(where: { $0.id == clip.trackId && !$0.locked }) {
                // Incompatible or locked drop lane: keep clip safely on its source track
                targetTrack = fallback
            } else {
                return (tracks, clips)
            }

            let safeStart = TimelineRules.resolveNonOverlappingStart(
                candidateStart: snapped,
                duration: clip.durationSec,
                trackId: targetTrack.id,
                ignoreClipId: clipId,
                clips: clips
            )
            let updated = clips.map { c -> Clip in
                guard c.id == clipId else { return c }
                let newScale: Float
                if targetTrack.type == .overlay && c.scale >= 0.99 { newScale = 0.55 }
                else if targetTrack.type == .video && c.trackId != targetTrack.id { newScale = 1.0 }
                else { newScale = c.scale }
                return c.copying(trackId: targetTrack.id, startTimeSec: safeStart, scale: newScale)
            }
            let pruned = TimelineRules.pruneEmptySecondaryTracks(tracks: newTracks, clips: updated)
            return (pruned, updated)
        }
        haptic(1)
    }

    func trimClip(clipId: String, newStartSec: Double, newDurationSec: Double, newTrimStartSec: Double) {
        guard let proj = activeProject, let clip = proj.clips.first(where: { $0.id == clipId }) else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) {
            showToast("Track is locked")
            haptic(0)
            return
        }
        let clamped = TimelineRules.clampTrim(
            clip: clip,
            newStartSec: newStartSec,
            newDurationSec: newDurationSec,
            newTrimStartSec: newTrimStartSec,
            fps: proj.fps
        )
        executeCommand("Trim \(clip.name)") { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.id == clipId else { return c }
                return c.copying(
                    startTimeSec: clamped.start,
                    durationSec: clamped.duration,
                    trimStartSec: clamped.trimStart
                )
            }
            return (tracks, updated)
        }
    }

    /// Mirrors desktop `clip.trimStartToPlayhead` (Q key alternative for touch).
    func trimStartToPlayhead() {
        guard let proj = activeProject, let clip = selectedClip else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) { showToast("Track is locked"); return }
        let minDur = TimelineRules.minClipDuration(fps: proj.fps)
        let delta = playheadSec - clip.startTimeSec
        guard delta > 0.02 && delta <= clip.durationSec - minDur else {
            showToast("Move playhead inside clip")
            return
        }
        let sourceDelta = delta * Double(max(0.1, clip.speed))
        let doRipple = rippleEditEnabled
        let primaryId = TimelineRules.primaryVideoTrackId(tracks: proj.tracks)
        executeCommand("Trim Start to Playhead") { tracks, clips in
            var next = clips.map { c -> Clip in
                if c.id == clip.id {
                    return c.copying(
                        startTimeSec: doRipple ? clip.startTimeSec : clip.startTimeSec + delta,
                        durationSec: clip.durationSec - delta,
                        trimStartSec: clip.trimStartSec + sourceDelta
                    )
                }
                if doRipple && c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.epsilon {
                    return c.copying(startTimeSec: max(0, c.startTimeSec - delta))
                }
                return c
            }
            if doRipple && clip.trackId == primaryId {
                next = TimelineRules.applyMainTrackFollow(tracks: tracks, clips: next, mainTrackId: clip.trackId, removedStart: clip.startTimeSec, removedDuration: delta)
            }
            return (tracks, next)
        }
        if doRipple { playheadSec = clip.startTimeSec }
        haptic(1)
    }

    /// Mirrors desktop `clip.trimEndToPlayhead` (W key alternative for touch).
    func trimEndToPlayhead() {
        guard let proj = activeProject, let clip = selectedClip else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) { showToast("Track is locked"); return }
        let minDur = TimelineRules.minClipDuration(fps: proj.fps)
        let newDur = playheadSec - clip.startTimeSec
        guard newDur >= minDur && newDur < clip.durationSec - 0.02 else {
            showToast("Move playhead inside clip")
            return
        }
        let removed = clip.durationSec - newDur
        let doRipple = rippleEditEnabled
        let primaryId = TimelineRules.primaryVideoTrackId(tracks: proj.tracks)
        executeCommand("Trim End to Playhead") { tracks, clips in
            var next = clips.map { c -> Clip in
                if c.id == clip.id {
                    return c.copying(durationSec: newDur)
                }
                if doRipple && c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.epsilon {
                    return c.copying(startTimeSec: max(0, c.startTimeSec - removed))
                }
                return c
            }
            if doRipple && clip.trackId == primaryId {
                next = TimelineRules.applyMainTrackFollow(tracks: tracks, clips: next, mainTrackId: clip.trackId, removedStart: playheadSec, removedDuration: removed)
            }
            return (tracks, next)
        }
        haptic(1)
    }

    /// Mirrors desktop `gapEngine.ts` closeGap — shifts later clips left & follows main track.
    func closeGap(trackId: String, startSec: Double, durationSec: Double) {
        guard let proj = activeProject else { return }
        if TimelineRules.isTrackLocked(trackId, tracks: proj.tracks) { showToast("Track is locked"); return }
        let primaryId = TimelineRules.primaryVideoTrackId(tracks: proj.tracks)
        let doFollow = rippleEditEnabled && trackId == primaryId
        executeCommand("Close Gap") { tracks, clips in
            var next = clips.map { c -> Clip in
                guard c.trackId == trackId && c.startTimeSec >= startSec + durationSec - TimelineRules.epsilon else { return c }
                return c.copying(startTimeSec: max(0, c.startTimeSec - durationSec))
            }
            if doFollow {
                next = TimelineRules.applyMainTrackFollow(tracks: tracks, clips: next, mainTrackId: trackId, removedStart: startSec, removedDuration: durationSec)
            }
            return (tracks, next)
        }
        showToast("Gap closed", canUndo: true)
        haptic(0)
    }

    func closeAllGaps(trackId: String? = nil) {
        guard let proj = activeProject else { return }
        let targetTracks = trackId.map { id in proj.tracks.filter { $0.id == id } } ?? proj.tracks
        let unlocked = targetTracks.filter { !$0.locked }
        guard !unlocked.isEmpty else { showToast("Track is locked"); return }
        executeCommand("Close All Gaps") { tracks, clips in
            var next = clips
            for t in unlocked {
                var cursor = 0.0
                let sorted = next.filter { $0.trackId == t.id }.sorted { $0.startTimeSec < $1.startTimeSec }
                var map: [String: Double] = [:]
                for c in sorted {
                    if abs(c.startTimeSec - cursor) > TimelineRules.epsilon {
                        map[c.id] = cursor
                    }
                    cursor += c.durationSec
                }
                if !map.isEmpty {
                    next = next.map { c in map[c.id].map { c.copying(startTimeSec: $0) } ?? c }
                }
            }
            return (tracks, next)
        }
        showToast("All gaps closed", canUndo: true)
        haptic(0)
    }

    func joinClipWithNext(clipId: String) {
        guard let proj = activeProject,
              let clip = proj.clips.first(where: { $0.id == clipId }),
              let next = TimelineRules.findJoinableNextClip(for: clip, clips: proj.clips) else {
            showToast("No adjacent matching clip to join")
            return
        }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) { showToast("Track is locked"); return }
        executeCommand("Join \(clip.name)") { tracks, clips in
            let merged = clip.copying(durationSec: clip.durationSec + next.durationSec)
            let updated = clips.compactMap { c -> Clip? in
                if c.id == clip.id { return merged }
                if c.id == next.id { return nil }
                return c
            }
            selectedClipId = merged.id
            return (tracks, updated)
        }
        showToast("Clips joined", canUndo: true)
        haptic(1)
    }

    func renameClip(clipId: String, newName: String) {
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let proj = activeProject, let clip = proj.clips.first(where: { $0.id == clipId }) else { return }
        if TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) { showToast("Track is locked"); return }
        executeCommand("Rename Clip") { tracks, clips in
            (tracks, clips.map { $0.id == clipId ? $0.copying(name: trimmed) : $0 })
        }
    }

    func deleteAllClipsOnTrack(trackId: String) {
        guard let proj = activeProject else { return }
        if TimelineRules.isTrackLocked(trackId, tracks: proj.tracks) { showToast("Track is locked"); return }
        executeCommand("Clear Track") { tracks, clips in
            let nextClips = clips.filter { $0.trackId != trackId }
            let nextTracks = TimelineRules.pruneEmptySecondaryTracks(tracks: tracks, clips: nextClips)
            return (nextTracks, nextClips)
        }
        selectedClipId = nil
        showToast("Track cleared", canUndo: true)
        haptic(1)
    }

    func toggleRippleEdit() {
        rippleEditEnabled.toggle()
        showToast(rippleEditEnabled ? "Ripple edit ON" : "Ripple edit OFF")
        haptic(0)
    }

    func toggleMagneticSnap() {
        scenario.magneticSnapEnabled.toggle()
        showToast(scenario.magneticSnapEnabled ? "Magnetic snap ON" : "Magnetic snap OFF")
        haptic(0)
    }

    func cycleSelectedSpeed() {
        guard let proj = activeProject, let clip = selectedClip else { return }
        guard !TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
        let next: Float = clip.speed == 1.0 ? 1.5 : (clip.speed == 1.5 ? 2.0 : (clip.speed == 2.0 ? 0.5 : 1.0))
        executeCommand("Speed \(next)x") { tracks, clips in
            (tracks, clips.map { c in var copy = c; if c.id == clip.id { copy.speed = next }; return copy })
        }
        showToast("Speed set to \(next)x")
    }

    func toggleSelectedMute() {
        guard let proj = activeProject, let clip = selectedClip else { return }
        guard !TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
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
        haptic(0)
    }

    func toggleTrackVisibility(trackId: String) {
        executeCommand("Toggle Track Visibility") { tracks, clips in
            (tracks.map { t in var copy = t; if t.id == trackId { copy.hidden = !t.isHidden }; return copy }, clips)
        }
        haptic(0)
    }

    func toggleKeyframeAtPlayhead() {
        guard let proj = activeProject, let clip = selectedClip else { return }
        guard !TimelineRules.isTrackLocked(clip.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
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

    func addVoiceOverClip(durationSec: Double, filePath: String? = nil, label: String? = nil) {
        let dur = max(0.4, durationSec)
        let clipName = label ?? "Voice-Over \(formatTimecode(dur))"
        if let filePath {
            saveAssetsToBin([MediaAsset(id: filePath, name: clipName, kind: .audio, durationSec: dur, aspectLabel: "Audio", colorSeedHex: 0x194D42)], showConfirmation: false)
        }
        executeCommand("Record Voice-Over") { tracks, clips in
            let resolved = TimelineRules.resolveInsertTrack(
                trackType: .audio,
                startSec: playheadSec,
                durationSec: dur,
                tracks: tracks,
                clips: clips,
                makeId: { seq += 1; return "t-aud-\(seq)" }
            )
            let newTracks = resolved.tracks
            let track = resolved.track
            seq += 1
            let clip = Clip(
                id: "c-\(seq)", trackId: track.id, mediaAssetId: filePath, kind: .audio,
                name: clipName, startTimeSec: playheadSec,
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
            tracks: copy.tracks, clips: copy.clips, updatedAtLabel: "Just now",
            updatedAtEpochMs: ProjectTimestampFormatter.nowEpochMs(), hasCrashDraft: false,
            mediaAssets: copy.mediaAssets
        )
        projects.insert(dup, at: 0)
        ClypraEngineHost.devLog(category: "project", msg: "project_duplicated", fieldsJson: "{\"id\":\"\(dup.id)\"}")
        showToast("Duplicated \"\(project.name)\"")
    }

    func deleteProject(_ project: Project) {
        ProjectThumbnailService.shared.deleteThumbnail(projectId: project.id)
        projects.removeAll { $0.id == project.id }
        if activeProjectId == project.id {
            closeEditor()
        }
        thumbnailVersion &+= 1
        deleteProjectConfirmTarget = nil
        ProjectPersistence.save(PersistedAppState(
            version: 3,
            darkTheme: darkTheme,
            defaultAspect: defaultAspect,
            defaultFps: defaultFps,
            previewQuality: previewQuality,
            proxyEditingEnabled: proxyEditingEnabled,
            autoSaveEnabled: autoSaveEnabled,
            projects: projects,
            magneticSnapEnabled: scenario.magneticSnapEnabled,
            hapticsEnabled: scenario.hapticsEnabled,
            reduceMotion: scenario.reduceMotion,
            isOnline: scenario.isOnline,
            themeTransitionStyle: themeTransitionStyle.rawValue
        ))
        ClypraEngineHost.devLog(category: "project", msg: "project_deleted", fieldsJson: "{\"id\":\"\(project.id)\",\"remaining\":\(projects.count)}")
        showToast("Deleted \"\(project.name)\"")
    }

    func snapTime(_ candidateSec: Double, ignoreClipId: String, clips: [Clip]) -> Double {
        guard let proj = activeProject else { return max(0, candidateSec) }
        let dur = clips.first(where: { $0.id == ignoreClipId })?.durationSec ?? 0
        return TimelineRules.evaluateDragSnap(
            candidateStartSec: candidateSec,
            clipDurationSec: dur,
            ignoreClipId: ignoreClipId,
            clips: clips,
            tracks: proj.tracks,
            playheadSec: playheadSec,
            sequenceEndSec: proj.totalDurationSec,
            pixelsPerSecond: Double(pixelsPerSecond),
            snapEnabled: scenario.magneticSnapEnabled
        ).startTimeSec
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
        valign: String = "center",
        letterSpacing: Float = 0,
        strokeWidth: Float = 0,
        strokeColorHex: UInt32 = 0x000000,
        bgOpacity: Float = 0.74,
        bgRadius: Float = 8,
        effectStyle: String = "none",
        templateId: String? = nil,
        textTemplateSpecJson: String? = nil,
        textTemplateControlsJson: String? = nil,
        textEffectSpecJson: String? = nil,
        revisionId: String? = nil,
        contentHash: String? = nil,
        durationSecOverride: Double? = nil
    ) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if let cid = editingClipId, let existing = activeProject?.clips.first(where: { $0.id == cid }), let proj = activeProject {
            guard !TimelineRules.isTrackLocked(existing.trackId, tracks: proj.tracks) else {
                showToast("Track is locked")
                return
            }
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
                    copy.textValign = valign
                    copy.textLetterSpacing = letterSpacing
                    copy.textStrokeWidth = strokeWidth
                    copy.textStrokeColorHex = strokeColorHex
                    copy.textBgOpacity = bgOpacity
                    copy.textBgRadius = bgRadius
                    copy.textEffectStyle = effectStyle
                    copy.textTemplateId = templateId
                    copy.textTemplateSpecJson = textTemplateSpecJson
                    copy.textTemplateControlsJson = textTemplateControlsJson
                    copy.textEffectSpecJson = textEffectSpecJson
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
        let targetDur = max(0.5, durationSecOverride ?? 3.5)
        executeCommand(templateId != nil ? "Add Text Template" : "Add Text") { tracks, clips in
            let resolved = TimelineRules.resolveInsertTrack(
                trackType: .text,
                startSec: playheadSec,
                durationSec: targetDur,
                tracks: tracks,
                clips: clips,
                makeId: { seq += 1; return "t-tx-\(seq)" }
            )
            let newTracks = resolved.tracks
            let track = resolved.track
            seq += 1
            let clip = Clip(
                id: "c-\(seq)", trackId: track.id, mediaAssetId: nil, kind: .text,
                name: trimmed, startTimeSec: playheadSec, durationSec: targetDur, mediaDurationSec: targetDur,
                colorSeedHex: templateId != nil ? 0x254E70 : 0x5C3D1E,
                textContent: trimmed, textStyle: styleLabel,
                textColorHex: colorHex, textBgEnabled: bgEnabled, textFontSize: fontSize,
                textAlign: align, textEffectStyle: effectStyle, textSubtitle: subtitle,
                textTemplateId: templateId, textTemplateSpecJson: textTemplateSpecJson,
                textTemplateControlsJson: textTemplateControlsJson,
                textEffectSpecJson: textEffectSpecJson,
                textValign: valign, textLetterSpacing: letterSpacing,
                textStrokeWidth: strokeWidth, textStrokeColorHex: strokeColorHex,
                textBgOpacity: bgOpacity, textBgRadius: bgRadius,
                catalogRevisionId: revisionId, catalogContentHash: contentHash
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
            let resolved = TimelineRules.resolveInsertTrack(
                trackType: tType,
                startSec: playheadSec,
                durationSec: 3.5,
                tracks: tracks,
                clips: clips,
                makeId: { seq += 1; return "t-\(tType.rawValue)-\(seq)" }
            )
            let newTracks = resolved.tracks
            let track = resolved.track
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

    func importCaptionCues(
        _ cues: [SubtitleCue],
        styleLabel: String,
        styleJson: String?,
        revisionId: String? = nil,
        contentHash: String? = nil,
        replaceExisting: Bool = false,
        kineticTemplateJson: String? = nil
    ) {
        guard !cues.isEmpty else { return }
        executeCommand(replaceExisting ? "Replace Captions" : "Import Captions") { tracks, clips in
            var newTracks = tracks
            var nextClips = replaceExisting ? clips.filter { $0.kind != .caption } : clips
            let track: Track
            if let existing = newTracks.first(where: { $0.type == .caption }) {
                track = existing
            } else {
                seq += 1
                track = Track(id: "t-cap-\(seq)", type: .caption, name: "Captions", index: newTracks.count)
                newTracks.append(track)
            }
            var firstId: String? = nil
            let sortedCues = cues.sorted(by: { $0.startSec < $1.startSec })
            for (idx, cue) in sortedCues.enumerated() {
                let txt = cue.text.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !txt.isEmpty else { continue }
                let cueStart = max(0, cue.startSec)
                let nextStart = idx + 1 < sortedCues.count ? max(cueStart, sortedCues[idx + 1].startSec) : .infinity
                let rawEnd = max(cueStart + 0.08, cue.endSec)
                let clampedEnd = min(rawEnd, nextStart)
                let dur = max(0.08, clampedEnd - cueStart)
                guard clampedEnd > cueStart else { continue }
                seq += 1
                let cid = "c-\(seq)"
                if firstId == nil { firstId = cid }
                let clip = Clip(
                    id: cid, trackId: track.id, mediaAssetId: nil, kind: .caption,
                    name: String(txt.prefix(24)), startTimeSec: cueStart,
                    durationSec: dur, mediaDurationSec: dur,
                    offsetY: 0.32,
                    colorSeedHex: 0x3A2E5C,
                    textContent: txt, textStyle: styleLabel,
                    textTemplateId: kineticTemplateJson == nil ? nil : "kinetic-intro-pop-v1",
                    textTemplateSpecJson: kineticTemplateJson,
                    textTemplateControlsJson: kineticTemplateJson == nil ? nil : "{}",
                    captionStyleJson: styleJson,
                    captionWordsJson: SubtitleTools.encodeWordTimings(cue.words),
                    catalogRevisionId: revisionId, catalogContentHash: contentHash
                )
                nextClips.append(clip)
            }
            // Enforce strict non-overlap across the entire caption track (even across multiple imports).
            let capIndices = nextClips.indices
                .filter { nextClips[$0].kind == .caption && nextClips[$0].trackId == track.id }
                .sorted { nextClips[$0].startTimeSec < nextClips[$1].startTimeSec }
            for k in 0..<max(0, capIndices.count - 1) {
                let i = capIndices[k]
                let j = capIndices[k + 1]
                let maxEnd = nextClips[j].startTimeSec
                if nextClips[i].startTimeSec + nextClips[i].durationSec > maxEnd {
                    let clampedDur = max(0.04, maxEnd - nextClips[i].startTimeSec)
                    nextClips[i].durationSec = clampedDur
                    nextClips[i].mediaDurationSec = clampedDur
                }
            }
            if let fid = firstId { selectedClipId = fid }
            return (newTracks, nextClips)
        }
        haptic(1)
        showToast("Imported \(cues.count) caption\(cues.count == 1 ? "" : "s")")
    }

    func updateCaptionCue(
        clipId: String?,
        text: String?,
        styleLabel: String?,
        styleJson: String?,
        applyStyleToAll: Bool,
        revisionId: String? = nil,
        contentHash: String? = nil,
        kineticTemplateJson: String? = nil
    ) {
        guard let proj = activeProject else { return }
        if !applyStyleToAll, let cid = clipId, let target = proj.clips.first(where: { $0.id == cid }) {
            guard !TimelineRules.isTrackLocked(target.trackId, tracks: proj.tracks) else {
                showToast("Track is locked")
                return
            }
        }
        let lockedIds = Set(proj.tracks.filter { $0.locked }.map(\.id))
        executeCommand(applyStyleToAll ? "Style All Captions" : "Edit Caption") { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.kind == .caption, !lockedIds.contains(c.trackId) else { return c }
                var copy = c
                if c.id == clipId, let t = text?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
                    copy.textContent = t
                    copy.name = String(t.prefix(24))
                }
                if c.id == clipId || applyStyleToAll {
                    if let lbl = styleLabel { copy.textStyle = lbl }
                    if let sj = styleJson { copy.captionStyleJson = sj }
                    copy.textTemplateSpecJson = kineticTemplateJson
                    copy.textTemplateId = kineticTemplateJson == nil ? nil : "kinetic-intro-pop-v1"
                    copy.textTemplateControlsJson = kineticTemplateJson == nil ? nil : "{}"
                    if let r = revisionId { copy.catalogRevisionId = r }
                    if let h = contentHash { copy.catalogContentHash = h }
                }
                return copy
            }
            return (tracks, updated)
        }
        haptic(1)
        showToast(applyStyleToAll ? "Updated all captions" : "Updated caption")
    }

    func splitCaptionCue(clipId: String) {
        guard let proj = activeProject, let target = proj.clips.first(where: { $0.id == clipId && $0.kind == .caption }) else { return }
        guard !TimelineRules.isTrackLocked(target.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
        let words = target.textContent.split(separator: " ").map(String.init)
        let midWord = max(1, words.count / 2)
        let halfDur = max(0.08, target.durationSec * 0.5)
        let remDur = max(0.08, target.durationSec - halfDur)
        let firstText = words.count >= 2 ? words[0..<midWord].joined(separator: " ") : target.textContent
        let secondText = words.count >= 2 ? words[midWord...].joined(separator: " ") : target.textContent
        executeCommand("Split Caption") { tracks, clips in
            var out: [Clip] = []
            for c in clips {
                if c.id == clipId {
                    var left = c
                    left.durationSec = halfDur
                    left.mediaDurationSec = halfDur
                    left.textContent = firstText
                    left.name = String(firstText.prefix(24))
                    left.captionWordsJson = nil
                    seq += 1
                    var right = c.copying(id: "c-\(seq)", name: String(secondText.prefix(24)), startTimeSec: c.startTimeSec + halfDur, durationSec: remDur)
                    right.textContent = secondText
                    right.captionWordsJson = nil
                    out.append(left)
                    out.append(right)
                } else {
                    out.append(c)
                }
            }
            return (tracks, out)
        }
        haptic(0)
    }

    func mergeCaptionWithNext(clipId: String) {
        guard let proj = activeProject else { return }
        let clips = proj.clips
        let sorted = clips.filter { $0.kind == .caption }.sorted { $0.startTimeSec < $1.startTimeSec }
        guard let idx = sorted.firstIndex(where: { $0.id == clipId }), idx + 1 < sorted.count else { return }
        let cur = sorted[idx]
        let nxt = sorted[idx + 1]
        guard !TimelineRules.isTrackLocked(cur.trackId, tracks: proj.tracks) &&
              !TimelineRules.isTrackLocked(nxt.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
        let mergedText = "\(cur.textContent) \(nxt.textContent)".trimmingCharacters(in: .whitespacesAndNewlines)
        let afterEnd = idx + 2 < sorted.count ? sorted[idx + 2].startTimeSec : .infinity
        let mergedEnd = min(max(cur.startTimeSec + cur.durationSec, nxt.startTimeSec + nxt.durationSec), afterEnd)
        executeCommand("Merge Captions") { tracks, all in
            let nextClips = all.compactMap { c -> Clip? in
                if c.id == nxt.id { return nil }
                if c.id == cur.id {
                    var copy = c
                    copy.textContent = mergedText
                    copy.name = String(mergedText.prefix(24))
                    copy.durationSec = max(0.08, mergedEnd - cur.startTimeSec)
                    copy.mediaDurationSec = copy.durationSec
                    copy.captionWordsJson = nil
                    return copy
                }
                return c
            }
            return (tracks, nextClips)
        }
        haptic(0)
    }

    func shiftAllCaptions(deltaSec: Double) {
        guard let proj = activeProject else { return }
        let lockedIds = Set(proj.tracks.filter { $0.locked }.map(\.id))
        executeCommand("Shift Captions") { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.kind == .caption, !lockedIds.contains(c.trackId) else { return c }
                var copy = c
                copy.startTimeSec = max(0.0, c.startTimeSec + deltaSec)
                return copy
            }
            return (tracks, updated)
        }
        haptic(0)
    }

    func deleteCaptionCue(clipId: String) {
        guard let proj = activeProject else { return }
        if let target = proj.clips.first(where: { $0.id == clipId }),
           TimelineRules.isTrackLocked(target.trackId, tracks: proj.tracks) {
            showToast("Track is locked")
            return
        }
        executeCommand("Delete Caption") { tracks, clips in
            if selectedClipId == clipId { selectedClipId = nil }
            return (tracks, clips.filter { $0.id != clipId })
        }
        haptic(0)
    }

    func fetchCatalog(_ kind: CatalogKind, includeBuiltIn: Bool = true) -> CatalogFetchResult {
        catalogRepo.fetch(kind, isOnline: effectiveIsOnline, includeBuiltIn: includeBuiltIn)
    }

    func refreshCatalog(_ kind: CatalogKind, force: Bool = false) async {
        guard effectiveIsOnline, RemoteCatalogClient.supportsLiveApi(kind: kind) else { return }
        if !force && catalogRepo.hasAttemptedRemote(kind) { return }
        isFetchingCatalog = true
        catalogFetchingKind = kind
        catalogFailedKinds.remove(kind)
        defer {
            if catalogFetchingKind == kind {
                isFetchingCatalog = false
                catalogFetchingKind = nil
            }
        }
        if let remote = await RemoteCatalogClient.fetchRemote(kind: kind) {
            catalogRepo.mergeRemote(kind, items: remote)
            catalogRevision += 1
        } else {
            catalogFailedKinds.insert(kind)
            catalogRevision += 1
        }
    }

    func updateTransitionDuration(_ durationSec: Double) {
        guard let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video }) else { return }
        let clamped = min(max(durationSec, 0.2), 2.0)
        executeCommand("Transition Duration") { tracks, clips in
            (tracks, clips.map { c in
                var copy = c
                if copy.id == target.id { copy.transitionDurationSec = clamped }
                return copy
            })
        }
    }

    func applyCatalogItem(_ item: CatalogItem) {
        catalogRepo.markCached(item)
        switch item.kind {
        case .filter:
            applyFilterClip(
                preset: item.title,
                intensity: 1.0,
                revisionId: item.revisionId,
                contentHash: item.contentHash,
                recordHistory: true
            )
            showToast("Added filter clip: \(item.title)")
        case .videoEffect:
            guard let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image }) else {
                showToast("Add a video or image clip first")
                return
            }
            executeCommand("Effect \(item.title)") { tracks, clips in
                (tracks, clips.map { c in var copy = c; if c.id == target.id { copy.effectKind = item.title; copy.catalogRevisionId = item.revisionId; copy.catalogContentHash = item.contentHash }; return copy })
            }
            showToast("Applied effect: \(item.title)")
        case .bodyEffect:
            guard let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image }) else {
                showToast("Add a video or image clip first")
                return
            }
            let clearing = target.bodyEffectKind == item.title
            executeCommand("Body FX \(item.title)") { tracks, clips in
                (tracks, clips.map { c in
                    var copy = c
                    if c.id == target.id {
                        copy.bodyEffectKind = clearing ? nil : item.title
                        copy.catalogRevisionId = item.revisionId
                        copy.catalogContentHash = item.contentHash
                    }
                    return copy
                })
            }
            showToast(clearing ? "Removed body effect: \(item.title)" : "Applied \(item.title) (on-device matte)")
        case .transition:
            guard let target = selectedClip ?? activeProject?.clips.first(where: { $0.kind == .video }) else {
                showToast("Add a video clip first")
                return
            }
            executeCommand("Transition \(item.title)") { tracks, clips in
                (tracks, clips.map { c in var copy = c; if c.id == target.id { copy.transitionAfter = item.title; copy.catalogRevisionId = item.revisionId; copy.catalogContentHash = item.contentHash }; return copy })
            }
            RemoteCatalogClient.saveDownloadedTransition(item)
            catalogRepo.markCached(item)
            showToast("Transition: \(item.title)")
        case .textEffect:
            preferredTextStudioTab = "effects"
            activeSheet = .text
        case .textTemplate:
            preferredTextStudioTab = "templates"
            activeSheet = .text
        case .captionStyle:
            activeSheet = .captions
        case .sticker:
            if let urlStr = item.thumbnailUrl, urlStr.hasPrefix("https://"), let url = URL(string: urlStr) {
                let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
                // Store applied stickers under Documents/media/stickers/ (never regenerable stickers_cache)
                // so Clear Cache and 32 MB LRU eviction cannot delete project-referenced stickers offline.
                let mediaStickersDir = docs.appendingPathComponent("media/stickers", isDirectory: true)
                try? FileManager.default.createDirectory(at: mediaStickersDir, withIntermediateDirectories: true)
                let legacyCacheDir = docs.appendingPathComponent("stickers_cache", isDirectory: true)
                let safeId = item.id.replacingOccurrences(of: "[^a-zA-Z0-9_-]+", with: "_", options: .regularExpression)
                let idHash = SHA256.hash(data: Data(item.id.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
                let dst = mediaStickersDir.appendingPathComponent("\(idHash).png")
                let legacyDst = legacyCacheDir.appendingPathComponent("\(safeId).png")
                if !FileManager.default.fileExists(atPath: dst.path),
                   FileManager.default.fileExists(atPath: legacyDst.path) {
                    try? FileManager.default.copyItem(at: legacyDst, to: dst)
                }
                if FileManager.default.fileExists(atPath: dst.path) {
                    importMediaAssets([MediaAsset(id: dst.path, name: item.title, kind: .image, durationSec: 3.0, aspectLabel: "Sticker", colorSeedHex: item.colorSeedHex)], asOverlay: true)
                    showToast("Added sticker: \(item.title)")
                } else if !effectiveIsOnline {
                    showToast("Connect online to download sticker assets")
                } else {
                    showToast("Downloading \(item.title)…")
                    let title = item.title
                    let seed = item.colorSeedHex
                    let targetProjectId = activeProjectId
                    var req = URLRequest(url: url, timeoutInterval: 15.0)
                    req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
                    Task {
                        if let (data, resp) = try? await URLSession.shared.data(for: req),
                           let http = resp as? HTTPURLResponse,
                           (200...299).contains(http.statusCode),
                           data.count > 64,
                           data.count <= 16 * 1024 * 1024,
                           UIImage(data: data) != nil {
                            try? data.write(to: dst, options: .atomic)
                            await MainActor.run {
                                guard self.activeProjectId == targetProjectId else { return }
                                self.importMediaAssets([MediaAsset(id: dst.path, name: title, kind: .image, durationSec: 3.0, aspectLabel: "Sticker", colorSeedHex: seed)], asOverlay: true)
                                self.showToast("Added sticker: \(title)")
                            }
                        } else {
                            await MainActor.run {
                                self.showToast("Couldn't download sticker — check connection")
                            }
                        }
                    }
                }
            } else {
                showToast("Connect online to download sticker assets")
            }
        case .audio:
            if item.id.hasPrefix("/") && FileManager.default.fileExists(atPath: item.id) {
                importMediaAssets([MediaAsset(id: item.id, name: item.title, kind: .audio, durationSec: item.durationSec ?? 15, aspectLabel: "Audio", colorSeedHex: item.colorSeedHex)], asOverlay: false)
            } else {
                activeSheet = .audio
                showToast("Import audio or record Voice-Over")
            }
        case .stockClip:
            showToast("Import clips from Photos or Files")
        case .textAnimation, .mediaAnimation:
            if selectedClip != nil || activeProject?.clips.isEmpty == false {
                if selectedClip == nil {
                    selectedClipId = activeProject?.clips.first(where: { item.kind == .textAnimation ? ($0.kind == .text || $0.kind == .caption) : ($0.kind == .video || $0.kind == .image) })?.id
                        ?? activeProject?.clips.first?.id
                }
                activeSheet = .animation
            } else {
                showToast("Add a clip to apply animations")
            }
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
        guard let proj = activeProject, let target = selectedClip else { return }
        guard !TimelineRules.isTrackLocked(target.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
        executeCommand(label) { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.id == target.id else { return c }
                var copy = c
                if let v = offsetX { copy.offsetX = v.isFinite ? max(-4.0, min(4.0, v)) : copy.offsetX }
                if let v = offsetY { copy.offsetY = v.isFinite ? max(-4.0, min(4.0, v)) : copy.offsetY }
                if let v = scale { copy.scale = max(0.25, min(3.0, v)) }
                if let v = rotationDeg { copy.rotationDeg = v }
                if let v = opacity { copy.opacity = max(0.0, min(1.0, v)) }
                if let v = flipX { copy.flipX = v }
                if let v = flipY { copy.flipY = v }
                if let v = blendMode { copy.blendMode = v }
                if let v = fitMode { copy.fitMode = v }
                // Auto-update / insert keyframes at playhead when clip already has keyframes enabled
                if !copy.keyframes.isEmpty {
                    let localOffset = max(0, min(copy.durationSec, playheadSec - copy.startTimeSec))
                    func upsert(_ prop: String, _ val: Float) {
                        if let idx = copy.keyframes.firstIndex(where: { $0.property == prop && abs($0.timeOffsetSec - localOffset) < 0.08 }) {
                            copy.keyframes[idx].value = val
                        } else if copy.keyframes.contains(where: { $0.property == prop }) || prop == "scale" {
                            copy.keyframes.append(Keyframe(id: "kf-\(UUID().uuidString.prefix(8).lowercased())", timeOffsetSec: localOffset, property: prop, value: val))
                        }
                    }
                    if let _ = scale { upsert("scale", copy.scale) }
                    if let _ = offsetX { upsert("offsetX", copy.offsetX) }
                    if let _ = offsetY { upsert("offsetY", copy.offsetY) }
                    if let _ = rotationDeg { upsert("rotationDeg", copy.rotationDeg) }
                    if let _ = opacity { upsert("opacity", copy.opacity) }
                }
                return copy
            }
            return (tracks, updated)
        }
    }

    func bookmarkKey(kind: CatalogKind, id: String) -> String {
        "\(kind.rawValue):\(id)"
    }

    func isBookmarked(_ item: CatalogItem) -> Bool {
        bookmarkedCatalogKeys.contains(bookmarkKey(kind: item.kind, id: item.id)) ||
            (item.kind == .filter && favoriteFilterIds.contains(item.id))
    }

    func toggleBookmark(_ item: CatalogItem) {
        let key = bookmarkKey(kind: item.kind, id: item.id)
        let added: Bool
        if bookmarkedCatalogKeys.contains(key) {
            bookmarkedCatalogKeys.remove(key)
            added = false
        } else {
            bookmarkedCatalogKeys.insert(key)
            added = true
        }
        UserDefaults.standard.set(Array(bookmarkedCatalogKeys), forKey: "clypra.bookmarkedCatalogKeys")
        if item.kind == .filter {
            if added {
                favoriteFilterIds.insert(item.id)
            } else {
                favoriteFilterIds.remove(item.id)
            }
            UserDefaults.standard.set(Array(favoriteFilterIds), forKey: "clypra.favFilters")
        }
        showToast(added ? "Bookmarked \(item.title)" : "Removed bookmark")
        haptic(0)
    }

    func toggleFavoriteFilter(_ id: String) {
        let key = bookmarkKey(kind: .filter, id: id)
        if favoriteFilterIds.contains(id) {
            favoriteFilterIds.remove(id)
            bookmarkedCatalogKeys.remove(key)
        } else {
            favoriteFilterIds.insert(id)
            bookmarkedCatalogKeys.insert(key)
        }
        UserDefaults.standard.set(Array(favoriteFilterIds), forKey: "clypra.favFilters")
        UserDefaults.standard.set(Array(bookmarkedCatalogKeys), forKey: "clypra.bookmarkedCatalogKeys")
        haptic(0)
    }

    func updateSelectedAnimation(
        phase: String,
        presetId: String?,
        duration: Float? = nil,
        loopSpeed: Float? = nil,
        recordHistory: Bool = true
    ) {
        guard let proj = activeProject, let target = selectedClip else { return }
        guard !TimelineRules.isTrackLocked(target.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
        let applyBlock: ([Track], [Clip]) -> ([Track], [Clip]) = { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.id == target.id else { return c }
                var copy = c
                switch phase {
                case "in":
                    copy.animInId = presetId
                    if let d = duration { copy.animInDuration = max(0.1, min(3.0, d)) }
                case "out":
                    copy.animOutId = presetId
                    if let d = duration { copy.animOutDuration = max(0.1, min(3.0, d)) }
                default:
                    copy.animLoopId = presetId
                    if let s = loopSpeed { copy.animLoopSpeed = max(0.25, min(3.0, s)) }
                }
                return copy
            }
            return (tracks, updated)
        }
        if recordHistory {
            executeCommand("Animate Clip", mutate: applyBlock)
        } else {
            guard let pid = activeProjectId else { return }
            projects = projects.map { p in
                guard p.id == pid else { return p }
                var next = p
                let res = applyBlock(p.tracks, p.clips)
                next.clips = res.1
                return next
            }
        }
    }

    func updateSelectedAudioProps(
        volume: Float? = nil,
        fadeInSec: Float? = nil,
        fadeOutSec: Float? = nil,
        pan: Float? = nil,
        recordHistory: Bool = true
    ) {
        guard let proj = activeProject, let target = selectedClip, target.kind == .audio || target.kind == .video else { return }
        guard !TimelineRules.isTrackLocked(target.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
        let applyBlock: ([Track], [Clip]) -> ([Track], [Clip]) = { tracks, clips in
            let updated = clips.map { c -> Clip in
                guard c.id == target.id else { return c }
                var copy = c
                if let v = volume { copy.volume = max(0, min(2, v)) }
                if let f = fadeInSec { copy.fadeInSec = max(0, min(Float(c.durationSec), f)) }
                if let f = fadeOutSec { copy.fadeOutSec = max(0, min(Float(c.durationSec), f)) }
                if let p = pan { copy.pan = max(-1, min(1, p)) }
                return copy
            }
            return (tracks, updated)
        }
        if recordHistory {
            executeCommand("Adjust Audio", mutate: applyBlock)
        } else {
            guard let pid = activeProjectId else { return }
            projects = projects.map { p in
                guard p.id == pid else { return p }
                var next = p
                let res = applyBlock(p.tracks, p.clips)
                next.clips = res.1
                return next
            }
        }
    }

    /// Adds or updates a first-class timeline `filter` clip on a dedicated `FILTER` track
    /// (desktop `trackTypeConfig.ts` & `evaluator.ts` parity).
    func applyFilterClip(
        preset: String,
        intensity: Float,
        revisionId: String? = nil,
        contentHash: String? = nil,
        recordHistory: Bool = true
    ) {
        guard let pid = activeProjectId, let proj = activeProject else { return }
        let cleanPreset = preset.trimmingCharacters(in: .whitespacesAndNewlines)
        let clampedInt = max(0, min(1, intensity))
        let displayLabel: String = {
            if cleanPreset.hasPrefix("builtin:") {
                return cleanPreset.dropFirst(8).replacingOccurrences(of: "-", with: " ").capitalized
            }
            if cleanPreset.lowercased().hasSuffix(".cube") {
                return URL(fileURLWithPath: cleanPreset).deletingPathExtension().lastPathComponent
            }
            return cleanPreset
        }()
        let existingFilter: Clip? = {
            if let sel = selectedClip, sel.kind == .filter { return sel }
            return TimelineRules.activeFilterClip(tracks: proj.tracks, clips: proj.clips, at: playheadSec)
        }()

        let mutate: ([Track], [Clip]) -> ([Track], [Clip]) = { tracks, clips in
            if cleanPreset.isEmpty || cleanPreset == "None" {
                if let ef = existingFilter {
                    return (tracks, clips.filter { $0.id != ef.id })
                }
                return (tracks, clips)
            }
            if let ef = existingFilter {
                let updated = clips.map { c -> Clip in
                    guard c.id == ef.id else { return c }
                    var copy = c
                    copy.name = displayLabel
                    copy.filterPreset = cleanPreset
                    copy.filterIntensity = clampedInt
                    if let r = revisionId { copy.catalogRevisionId = r }
                    if let h = contentHash { copy.catalogContentHash = h }
                    return copy
                }
                return (tracks, updated)
            }
            let spanStart: Double
            let spanDur: Double
            if let sel = self.selectedClip, sel.kind == .video || sel.kind == .image {
                spanStart = sel.startTimeSec
                spanDur = max(0.3, sel.durationSec)
            } else {
                let total = max(0.0, proj.totalDurationSec)
                spanStart = max(0.0, min(self.playheadSec, max(0.0, total - 0.5)))
                spanDur = total > spanStart + 0.3 ? (total - spanStart) : 5.0
            }
            self.seq += 1
            let trackId = "t-f-\(self.seq)"
            let ensured = TimelineRules.resolveInsertTrack(
                trackType: .filter,
                startSec: spanStart,
                durationSec: spanDur,
                tracks: tracks,
                clips: clips,
                makeId: { trackId }
            )
            self.seq += 1
            let clip = Clip(
                id: "c-\(self.seq)",
                trackId: ensured.track.id,
                mediaAssetId: nil,
                kind: .filter,
                name: displayLabel,
                startTimeSec: spanStart,
                durationSec: spanDur,
                trimStartSec: 0,
                mediaDurationSec: spanDur,
                colorSeedHex: 0x0F766E,
                filterPreset: cleanPreset,
                filterIntensity: clampedInt,
                catalogRevisionId: revisionId,
                catalogContentHash: contentHash
            )
            // Clear conflicting legacy per-clip filter overrides on overlapped media so the
            // newly applied F-track filter clip takes immediate effect across preview and export.
            let spanEnd = spanStart + spanDur
            let clearedClips = clips.map { c -> Clip in
                guard c.kind == .video || c.kind == .image,
                      c.filterPreset != "None",
                      !c.filterPreset.isEmpty,
                      c.startTimeSec < spanEnd,
                      (c.startTimeSec + c.durationSec) > spanStart else { return c }
                var copy = c
                copy.filterPreset = "None"
                copy.filterIntensity = 1.0
                return copy
            }
            return (ensured.tracks, clearedClips + [clip])
        }

        if recordHistory {
            executeCommand(cleanPreset == "None" ? "Remove Filter" : "Filter \(displayLabel)", mutate: mutate)
        } else {
            projects = projects.map { p in
                guard p.id == pid else { return p }
                var next = p
                let (nt, nc) = mutate(p.tracks, p.clips)
                next.tracks = nt
                next.clips = nc
                next.updatedAtLabel = "Just now"
                next.updatedAtEpochMs = ProjectTimestampFormatter.nowEpochMs()
                return next
            }
        }
    }

    func updateSelectedColorAndEffect(
        filterPreset: String? = nil,
        filterIntensity: Float? = nil,
        exposure: Float? = nil,
        contrast: Float? = nil,
        saturation: Float? = nil,
        temperature: Float? = nil,
        tint: Float? = nil,
        brightness: Float? = nil,
        vignette: Float? = nil,
        grainIntensity: Float? = nil,
        effectKind: String? = nil,
        recordHistory: Bool = true
    ) {
        guard let proj = activeProject else { return }
        let target = selectedClip ?? proj.clips.first(where: { $0.kind == .video || $0.kind == .image })
        guard let target else { return }
        guard !TimelineRules.isTrackLocked(target.trackId, tracks: proj.tracks) else {
            showToast("Track is locked")
            return
        }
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
                    if let v = temperature { copy.temperature = max(-1, min(1, v)) }
                    if let v = tint { copy.tint = max(-1, min(1, v)) }
                    if let v = brightness { copy.brightness = max(-1, min(1, v)) }
                    if let v = vignette { copy.vignette = max(0, min(1, v)) }
                    if let v = grainIntensity { copy.grainIntensity = max(0, min(1, v)) }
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
                    if let v = temperature { copy.temperature = max(-1, min(1, v)) }
                    if let v = tint { copy.tint = max(-1, min(1, v)) }
                    if let v = brightness { copy.brightness = max(-1, min(1, v)) }
                    if let v = vignette { copy.vignette = max(0, min(1, v)) }
                    if let v = grainIntensity { copy.grainIntensity = max(0, min(1, v)) }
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
        let order = ["9:16", "4:5", "16:9", "1:1", "21:9"]
        let idx = order.firstIndex(of: current.aspectRatio) ?? 0
        let nextRatio = order[(idx + 1) % order.count]
        let dims: (Int, Int) = switch nextRatio {
        case "16:9": (1920, 1080)
        case "4:5": (1080, 1350)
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
            next.updatedAtEpochMs = ProjectTimestampFormatter.nowEpochMs()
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
        let order = TimelineRules.layerZIndexMap(tracks: proj.tracks)
        let hiddenIds = Set(proj.tracks.filter { $0.isHidden }.map { $0.id })
        return proj.clips.filter { c in
            !hiddenIds.contains(c.trackId) &&
            t >= c.startTimeSec && (t < c.startTimeSec + c.durationSec || (proj.totalDurationSec > 0 && abs(t - proj.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - proj.totalDurationSec) < 0.05))
        }.sorted { (order[$0.trackId] ?? 0) < (order[$1.trackId] ?? 0) }
    }

    func formatTimecode(_ sec: Double) -> String {
        let s = max(0, Int(sec))
        return String(format: "%02d:%02d", s / 60, s % 60)
    }
}
