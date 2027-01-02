package com.clypra.mobile.prototype.state

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.clypra.mobile.prototype.model.CatalogFetchResult
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.CatalogRepository
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.DebugScenario
import com.clypra.mobile.prototype.model.DummyFixtures
import com.clypra.mobile.prototype.model.EditCommand
import com.clypra.mobile.prototype.model.ExportConfig
import com.clypra.mobile.prototype.model.Keyframe
import com.clypra.mobile.prototype.model.MediaAsset
import com.clypra.mobile.prototype.model.MediaKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.SubtitleCue
import com.clypra.mobile.prototype.model.Track
import com.clypra.mobile.prototype.model.TrackType
import com.clypra.mobile.prototype.ui.editor.TimelineRules
import com.clypra.mobile.prototype.ui.components.ProjectThumbnailService
import com.clypra.mobile.prototype.persistence.PersistedAppState
import com.clypra.mobile.prototype.persistence.ProjectPersistence
import androidx.compose.ui.geometry.Offset
import com.clypra.mobile.prototype.ui.ThemeTransitionStyle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

enum class HomeTab { EDIT, TEMPLATES, PROJECTS, CAPTURE, SETTINGS }
enum class EditorSheet {
    NONE, MEDIA_PICKER, TEXT, CAPTIONS, AUDIO, FILTERS, FILTERS_EFFECTS, TRANSFORM, ANIMATION, CATALOG, HISTORY, EXPORT_SETTINGS, SEND_TO_DESKTOP
}
enum class ExportStage { IDLE, RUNNING, COMPLETE, FAILED }
enum class TransferStage { IDLE, SCANNING, WAITING_APPROVAL, TRANSFERRING, COMPLETE, OFFLINE, DECLINED }

data class ToastMessage(
    val id: Long,
    val text: String,
    val canUndo: Boolean = false
)

/**
 * Single state owner for the clickable dummy-data prototype.
 * All timeline edits route through executeCommand() so Undo/Redo and the Visual History sheet
 * match desktop's src/core/history/CommandJournal.ts contract.
 */
class PrototypeStore {
    var darkTheme by mutableStateOf(true)
    var themeTransitionStyle by mutableStateOf(ThemeTransitionStyle.RANDOM)
    var lastPlayedThemeTransition by mutableStateOf<ThemeTransitionStyle?>(null)
    var themeTransitionTrigger by mutableIntStateOf(0)
    var splashReplayTrigger by mutableIntStateOf(0)
    var pendingDarkTheme by mutableStateOf<Boolean?>(null)
    var themeTransitionOrigin by mutableStateOf(Offset.Unspecified)

    fun toggleTheme(targetDark: Boolean = !darkTheme, origin: Offset = Offset.Unspecified) {
        if (targetDark == darkTheme) return
        pendingDarkTheme = targetDark
        themeTransitionOrigin = origin
        themeTransitionTrigger++
    }
    val catalogRepo = CatalogRepository()
    val engineSession = com.clypra.mobile.prototype.engine.NativeEngineSession()
    var defaultAspect by mutableStateOf("9:16")
    var defaultFps by mutableIntStateOf(30)
    var previewQuality by mutableStateOf("High")
    var proxyEditingEnabled by mutableStateOf(false)
    var autoSaveEnabled by mutableStateOf(true)
    var scenario by mutableStateOf(DebugScenario())

    var homeTab by mutableStateOf(HomeTab.EDIT)
    var previousHomeTab by mutableStateOf(HomeTab.EDIT)
    var navDirection by mutableStateOf(1)
    var showSpotlightSearch by mutableStateOf(false)

    fun navigateToHomeTab(next: HomeTab) {
        if (next == homeTab) return
        if (next == HomeTab.CAPTURE && homeTab != HomeTab.CAPTURE) {
            previousHomeTab = homeTab
        }
        navDirection = if (next.ordinal >= homeTab.ordinal) 1 else -1
        homeTab = next
    }

    fun returnFromCapture() {
        val target = if (previousHomeTab == HomeTab.CAPTURE) HomeTab.EDIT else previousHomeTab
        navDirection = -1
        homeTab = target
    }
    var spotlightOrigin by mutableStateOf(Offset.Unspecified)
    var recentSearches by mutableStateOf<List<String>>(emptyList())

    fun openSpotlight(origin: Offset = Offset.Unspecified) {
        refreshRelativeClock()
        spotlightOrigin = origin
        showSpotlightSearch = true
    }

    fun recordSearchQuery(q: String) {
        val clean = q.trim()
        if (clean.isEmpty()) return
        recentSearches = (listOf(clean) + recentSearches.filterNot { it.equals(clean, ignoreCase = true) }).take(6)
    }
    var projects by mutableStateOf<List<Project>>(emptyList())
    var nowEpochMs by mutableLongStateOf(com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs())

    fun refreshRelativeClock() {
        nowEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
    }
    var searchQuery by mutableStateOf("")
    var isHomeLoading by mutableStateOf(false)
    var crashDraftDismissed by mutableStateOf(false)

    // Active Editor session
    var activeProjectId by mutableStateOf<String?>(null)
    var thumbnailVersion by mutableIntStateOf(0)
    var playheadSec by mutableDoubleStateOf(0.0)
    var isPlaying by mutableStateOf(false)
    var isFullscreen by mutableStateOf(false)
    var selectedClipId by mutableStateOf<String?>(null)
    var isOverlayToolbarOpen by mutableStateOf(false)
    var rippleEditEnabled by mutableStateOf(false)
    var showClipActions by mutableStateOf(false)
    var pendingImportAsOverlay by mutableStateOf(false)
    var pixelsPerSecond by mutableFloatStateOf(72f)
    var isDeviceOnline by mutableStateOf(true)
    val effectiveIsOnline: Boolean get() = scenario.isOnline && isDeviceOnline
    var activeSheet by mutableStateOf(EditorSheet.NONE)
    var activeCatalogKind by mutableStateOf(CatalogKind.STICKER)
    var catalogRevision by mutableIntStateOf(0)
    var isFetchingCatalog by mutableStateOf(false)
    var catalogFetchingKind by mutableStateOf<CatalogKind?>(null)
    var catalogFailedKinds by mutableStateOf<Set<CatalogKind>>(emptySet())
    var isComparingOriginal by mutableStateOf(false)
    var favoriteFilterIds by mutableStateOf<Set<String>>(emptySet())
    var bookmarkedCatalogKeys by mutableStateOf<Set<String>>(emptySet())
    var sourceRangeAsset by mutableStateOf<com.clypra.mobile.prototype.model.ProjectMediaAsset?>(null)
    var pendingLongVideoImport by mutableStateOf<PendingLongVideoImport?>(null)
    private var favPrefs: android.content.SharedPreferences? = null
    private var appContext: android.content.Context? = null

    fun attachAppContext(context: android.content.Context) {
        appContext = context.applicationContext
    }
    var showDebugMenu by mutableStateOf(false)
    var showNewProjectSheet by mutableStateOf(false)
    var projectMenuTarget by mutableStateOf<Project?>(null)
    var deleteProjectConfirmTarget by mutableStateOf<Project?>(null)

    // Undo/Redo command journal
    var history by mutableStateOf<List<EditCommand>>(emptyList())
    var historyCursor by mutableIntStateOf(-1)
    var lastFlashClipId by mutableStateOf<String?>(null)

    // Export flow
    var exportConfig by mutableStateOf(ExportConfig())
    var exportStage by mutableStateOf(ExportStage.IDLE)
    var isExportPresented by mutableStateOf(false)
    var exportProgress by mutableFloatStateOf(0f)
    var exportFailureReason by mutableStateOf("")
    var exportFailureCode by mutableStateOf(com.clypra.mobile.prototype.engine.ExportErrorCode.UNKNOWN.code)
    var exportOutputPath by mutableStateOf<String?>(null)
    var exportActualBytes by mutableStateOf(0L)
    var exportElapsedSec by mutableDoubleStateOf(0.0)
    var exportStageLabel by mutableStateOf("Preparing…")
    var preferredSendMode by mutableStateOf("project")
    var preferredTextStudioTab by mutableStateOf<String?>(null)

    // Send to Desktop (LocalSend v2 mock)
    var transferStage by mutableStateOf(TransferStage.IDLE)
    var transferProgress by mutableFloatStateOf(0f)

    // Capture & Voice-Over mocks
    var isRecordingVideo by mutableStateOf(false)
    var captureSeconds by mutableIntStateOf(0)
    var capturedClipCount by mutableIntStateOf(0)
    var isRecordingVoiceOver by mutableStateOf(false)
    var voiceOverSeconds by mutableDoubleStateOf(0.0)

    // Toast + Telemetry HUD + Incoming share import state
    var toast by mutableStateOf<ToastMessage?>(null)
    var isImportingSharedMedia by mutableStateOf(false)
    var sharedImportLabel by mutableStateOf("Opening shared media…")
    var skipInitialSplash by mutableStateOf(false)
    var fpsEstimate by mutableIntStateOf(60)
    var lastFrameMs by mutableFloatStateOf(8.2f)

    // Persistent on-device caption generation state (survives closing CaptionsStudioSheet)
    private val captionScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var captionJob: Job? = null
    var isGeneratingCaptions by mutableStateOf(false)
    var captionGenerationClipName by mutableStateOf<String?>(null)
    var captionGenerationStartedMs by mutableLongStateOf(0L)
    var captionGenerationStatus by mutableStateOf<String?>(null)
    var captionGenerationError by mutableStateOf<String?>(null)

    fun startCaptionGeneration(
        context: android.content.Context,
        modelId: String,
        target: Clip,
        styleLabel: String,
        styleJson: String,
        revisionId: String?,
        contentHash: String?,
        onSuccess: (Int) -> Unit = {}
    ) {
        if (isGeneratingCaptions) return
        captionJob?.cancel()
        isGeneratingCaptions = true
        captionGenerationClipName = target.name
        captionGenerationStartedMs = System.currentTimeMillis()
        captionGenerationStatus = "Generating captions from ${target.name}…"
        captionGenerationError = null
        val appCtx = context.applicationContext
        captionJob = captionScope.launch {
            val res = com.clypra.mobile.prototype.engine.WhisperModelManager.transcribe(appCtx, modelId, target)
            isGeneratingCaptions = false
            res.onSuccess { cues ->
                importCaptionCues(
                    cues, styleLabel, styleJson,
                    revisionId = revisionId,
                    contentHash = contentHash,
                    replaceExisting = false,
                    kineticTemplateJson = null
                )
                val msg = "Generated ${cues.size} captions from ${target.name}."
                captionGenerationStatus = msg
                captionGenerationError = null
                showToast(msg)
                onSuccess(cues.size)
            }.onFailure { err ->
                val msg = err.message ?: "Transcription failed."
                captionGenerationError = msg
                captionGenerationStatus = null
                showToast(msg)
            }
        }
    }

    fun cancelCaptionGeneration() {
        captionJob?.cancel()
        captionJob = null
        isGeneratingCaptions = false
        captionGenerationStatus = null
        captionGenerationClipName = null
        showToast("Caption generation cancelled")
    }

    private var seq = 100

    val activeProject: Project?
        get() = projects.find { it.id == activeProjectId }

    val selectedClip: Clip?
        get() = activeProject?.clips?.find { it.id == selectedClipId }

    val canUndo: Boolean get() = historyCursor >= 0
    val canRedo: Boolean get() = historyCursor < history.size - 1

    fun showToast(text: String, canUndo: Boolean = false) {
        toast = ToastMessage(System.currentTimeMillis(), text, canUndo)
    }

    /** Centralized 6-phase cleanup mirroring desktop `ProjectStateReset.ts` + `CacheCoordinator.resetSessionCaches()`. */
    fun resetAllProjectState() {
        // Phase 1: Stop active playback & audio hardware
        isPlaying = false

        // Phase 2: Clear interaction & UI state
        selectedClipId = null
        isFullscreen = false
        isOverlayToolbarOpen = false
        isComparingOriginal = false
        showClipActions = false
        activeSheet = EditorSheet.NONE
        exportStage = ExportStage.IDLE
        isExportPresented = false
        exportConfig = exportConfig.copy(customFileName = "")
        sourceRangeAsset = null
        pendingLongVideoImport = null
        pendingImportAsOverlay = false

        // Phase 3: Reset timeline playhead
        playheadSec = 0.0

        // Phase 4: Reset undo/redo history
        history = emptyList()
        historyCursor = -1
        lastFlashClipId = null
    }

    fun openProject(projectId: String) {
        resetAllProjectState()
        activeProjectId = projectId
    }

    fun closeEditor() {
        val ctx = appContext
        val proj = activeProject
        val captureTime = playheadSec
        if (ctx != null && proj != null) {
            ProjectThumbnailService.captureAndSave(ctx, proj, preferredTimeSec = captureTime, force = true) {
                thumbnailVersion += 1
            }
            if (autoSaveEnabled) {
                ProjectPersistence.save(
                    ctx,
                    PersistedAppState(
                        darkTheme = darkTheme,
                        defaultAspect = defaultAspect,
                        defaultFps = defaultFps,
                        previewQuality = previewQuality,
                        proxyEditingEnabled = proxyEditingEnabled,
                        autoSaveEnabled = autoSaveEnabled,
                        projects = projects,
                        magneticSnapEnabled = scenario.magneticSnapEnabled,
                        hapticsEnabled = scenario.hapticsEnabled,
                        reduceMotion = scenario.reduceMotion,
                        isOnline = scenario.isOnline,
                        themeTransitionStyle = themeTransitionStyle.name
                    )
                )
            }
        }
        resetAllProjectState()
        activeProjectId = null
        thumbnailVersion += 1
    }

    fun syncSeqWithLoadedProjects(loaded: List<Project>) {
        val maxFound = loaded.flatMap { p ->
            listOf(p.id) + p.tracks.map { it.id } + p.clips.map { it.id } +
                p.clips.flatMap { c -> c.keyframes.map { it.id } }
        }.mapNotNull { id ->
            id.substringAfterLast('-').toIntOrNull()
        }.maxOrNull() ?: 100
        if (maxFound >= seq) seq = maxFound + 1
    }

    fun createProject(name: String, aspectRatio: String, openPickerAfter: Boolean) {
        val (w, h) = when (aspectRatio) {
            "16:9" -> 1920 to 1080
            "4:5" -> 1080 to 1350
            "1:1" -> 1080 to 1080
            "21:9" -> 2520 to 1080
            else -> 1080 to 1920
        }
        val uniqueId = "proj-${java.util.UUID.randomUUID().toString().take(8)}"
        val proj = Project(
            id = uniqueId,
            name = name.ifBlank { "Untitled Project" },
            aspectRatio = aspectRatio,
            width = w,
            height = h,
            fps = defaultFps,
            tracks = listOf(Track("t-v0", TrackType.VIDEO, "Main Video", 0)),
            clips = emptyList(),
            updatedAtLabel = "Just now",
            updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
        )
        projects = listOf(proj) + projects
        showNewProjectSheet = false
        openProject(proj.id)
        if (openPickerAfter) {
            pendingImportAsOverlay = false
            activeSheet = EditorSheet.MEDIA_PICKER
        }
    }

    /**
     * Opens media shared or opened from another app directly into a newly created project in the Editor,
     * matching the first visual asset's aspect ratio and dismissing any prior modal/editor state safely.
     */
    fun openSharedMediaAssets(assets: List<MediaAsset>, totalRequested: Int = assets.size): Boolean {
        val valid = assets.filterNot { it.isCorrupt }
        if (valid.isEmpty()) {
            showToast("Couldn't open shared media. File may be unavailable or unsupported.")
            return false
        }

        if (activeProjectId != null) {
            closeEditor()
        }
        showSpotlightSearch = false
        showNewProjectSheet = false
        projectMenuTarget = null
        deleteProjectConfirmTarget = null
        showDebugMenu = false

        val primaryVisual = valid.firstOrNull { it.kind != MediaKind.AUDIO } ?: valid.first()
        val aspect = when (primaryVisual.aspectLabel) {
            "16:9", "9:16", "4:5", "1:1", "21:9" -> primaryVisual.aspectLabel
            else -> defaultAspect
        }
        val projectName = com.clypra.mobile.prototype.platform.RealMediaImporter
            .suggestProjectName(primaryVisual.name, primaryVisual.kind)

        createProject(name = projectName, aspectRatio = aspect, openPickerAfter = false)
        importMediaAssets(valid, asOverlay = false)
        selectedClipId = activeProject?.clips?.firstOrNull()?.id
        playheadSec = 0.0

        val skipped = (totalRequested - valid.size).coerceAtLeast(0)
        val toastText = when {
            valid.size == 1 && skipped == 0 -> "Opened \"$projectName\""
            skipped == 0 -> "Opened ${valid.size} shared items"
            else -> "Opened ${valid.size} shared item(s) ($skipped skipped)"
        }
        showToast(toastText)

        appContext?.let { ctx ->
            if (autoSaveEnabled) {
                ProjectPersistence.save(
                    ctx,
                    PersistedAppState(
                        darkTheme = darkTheme,
                        defaultAspect = defaultAspect,
                        defaultFps = defaultFps,
                        previewQuality = previewQuality,
                        proxyEditingEnabled = proxyEditingEnabled,
                        autoSaveEnabled = autoSaveEnabled,
                        projects = projects,
                        magneticSnapEnabled = scenario.magneticSnapEnabled,
                        hapticsEnabled = scenario.hapticsEnabled,
                        reduceMotion = scenario.reduceMotion,
                        isOnline = scenario.isOnline,
                        themeTransitionStyle = themeTransitionStyle.name
                    )
                )
            }
        }
        return true
    }

    fun duplicateProject(project: Project) {
        val copy = project.copy(
            id = "proj-${java.util.UUID.randomUUID().toString().take(8)}",
            name = "${project.name} (Copy)",
            updatedAtLabel = "Just now",
            updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs(),
            hasCrashDraft = false
        )
        projects = listOf(copy) + projects
        showToast("Duplicated \"${project.name}\"")
    }

    fun deleteProject(project: Project) {
        appContext?.let { ProjectThumbnailService.deleteThumbnail(it, project.id) }
        projects = projects.filterNot { it.id == project.id }
        if (activeProjectId == project.id) {
            closeEditor()
        }
        thumbnailVersion += 1
        deleteProjectConfirmTarget = null
        showToast("Deleted \"${project.name}\"")
    }

    private val maxHistoryEntries = 100
    private var pendingGestureSnapshot: Pair<List<Track>, List<Clip>>? = null

    fun beginHistoryGesture() {
        if (pendingGestureSnapshot != null) return
        val proj = activeProject ?: return
        pendingGestureSnapshot = proj.tracks to proj.clips
    }

    fun commitHistoryGesture(label: String) {
        val (beforeTracks, beforeClips) = pendingGestureSnapshot ?: return
        pendingGestureSnapshot = null
        val proj = activeProject ?: return
        if (beforeTracks == proj.tracks && beforeClips == proj.clips) return
        pushHistoryCommand(label, beforeTracks, beforeClips, proj.tracks, proj.clips)
    }

    /** Flushes any in-flight gesture snapshot (e.g., when a slider sheet closes mid-drag). */
    fun flushPendingHistoryGesture(label: String = "Edit Adjustment") {
        commitHistoryGesture(label)
    }

    private fun pushHistoryCommand(
        label: String,
        beforeTracks: List<Track>,
        beforeClips: List<Clip>,
        afterTracks: List<Track>,
        afterClips: List<Clip>
    ) {
        val cmd = EditCommand(
            id = "cmd-${++seq}",
            label = label,
            timestampLabel = formatTimecode(playheadSec),
            beforeTracks = beforeTracks,
            beforeClips = beforeClips,
            afterTracks = afterTracks,
            afterClips = afterClips
        )
        val truncated = if (historyCursor >= 0) history.take(historyCursor + 1) else emptyList()
        val next = truncated + cmd
        history = if (next.size > maxHistoryEntries) next.takeLast(maxHistoryEntries) else next
        historyCursor = history.lastIndex
    }

    fun executeCommand(
        label: String,
        flashClipId: String? = null,
        mutate: (List<Track>, List<Clip>) -> Pair<List<Track>, List<Clip>>
    ) {
        val proj = activeProject ?: return
        val beforeTracks = proj.tracks
        val beforeClips = proj.clips
        val (afterTracks, afterClips) = mutate(beforeTracks, beforeClips)
        pendingGestureSnapshot = null
        pushHistoryCommand(label, beforeTracks, beforeClips, afterTracks, afterClips)
        lastFlashClipId = flashClipId
        updateActiveProject(afterTracks, afterClips)
    }

    fun undo() {
        if (!canUndo) return
        pendingGestureSnapshot = null
        val cmd = history[historyCursor]
        historyCursor--
        updateActiveProject(cmd.beforeTracks, cmd.beforeClips)
        showToast("Undid ${cmd.label}")
    }

    fun redo() {
        if (!canRedo) return
        pendingGestureSnapshot = null
        historyCursor++
        val cmd = history[historyCursor]
        updateActiveProject(cmd.afterTracks, cmd.afterClips)
        showToast("Redid ${cmd.label}")
    }

    fun jumpToHistory(index: Int) {
        if (index !in history.indices) return
        pendingGestureSnapshot = null
        historyCursor = index
        val cmd = history[index]
        updateActiveProject(cmd.afterTracks, cmd.afterClips)
        activeSheet = EditorSheet.NONE
        showToast("Restored \"${cmd.label}\"")
    }

    private fun updateActiveProject(tracks: List<Track>, clips: List<Clip>) {
        val id = activeProjectId ?: return
        projects = projects.map { p ->
            if (p.id == id) p.copy(
                tracks = tracks,
                clips = clips,
                updatedAtLabel = "Just now",
                updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
            ) else p
        }
        val maxEnd = clips.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0
        if (playheadSec > maxEnd) playheadSec = maxEnd
        if (selectedClipId != null && clips.none { it.id == selectedClipId }) {
            selectedClipId = null
        }
    }

    fun saveAssetsToBin(assets: List<MediaAsset>, showConfirmation: Boolean = true) {
        val valid = assets.filterNot { it.isCorrupt }
        val pid = activeProjectId ?: return
        if (valid.isEmpty()) return
        var added = 0
        projects = projects.map { p ->
            if (p.id != pid) p else {
                val existing = p.resolvedBinAssets.toMutableList()
                val seen = existing.map { it.id }.toMutableSet()
                valid.forEach { a ->
                    if (seen.add(a.id)) {
                        existing.add(
                            com.clypra.mobile.prototype.model.ProjectMediaAsset(
                                id = a.id,
                                name = a.name,
                                kind = a.kind,
                                durationSec = a.durationSec.coerceAtLeast(0.3),
                                aspectLabel = a.aspectLabel,
                                colorSeedHex = a.colorSeedHex,
                                isMissing = false
                            )
                        )
                        added++
                    }
                }
                p.copy(
                    mediaAssets = existing,
                    updatedAtLabel = "Just now",
                    updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
                )
            }
        }
        if (showConfirmation) {
            showToast(if (added > 0) "Saved $added item(s) to Project Bin" else "Already in Project Bin")
        }
    }

    fun assetUsageCount(assetId: String): Int =
        activeProject?.clips?.count { it.mediaAssetId == assetId } ?: 0

    fun renameBinAsset(assetId: String, newName: String) {
        val trimmed = newName.trim()
        val pid = activeProjectId ?: return
        if (trimmed.isEmpty()) return
        projects = projects.map { p ->
            if (p.id != pid) p else p.copy(
                mediaAssets = p.resolvedBinAssets.map { if (it.id == assetId) it.copy(name = trimmed) else it },
                updatedAtLabel = "Just now",
                updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
            )
        }
        showToast("Renamed to \"$trimmed\"")
    }

    fun removeBinAsset(assetId: String) {
        val pid = activeProjectId ?: return
        projects = projects.map { p ->
            if (p.id != pid) p else p.copy(
                mediaAssets = p.resolvedBinAssets.filterNot { it.id == assetId },
                updatedAtLabel = "Just now",
                updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
            )
        }
        showToast("Removed from Project Bin")
    }

    /**
     * Adds a specific In→Out cut-out range of a Project Bin asset to the timeline
     * (desktop `SourcePreview.tsx` parity).
     */
    fun addAssetRangeToTimeline(
        asset: com.clypra.mobile.prototype.model.ProjectMediaAsset,
        inSec: Double,
        outSec: Double,
        asOverlay: Boolean
    ) {
        saveAssetsToBin(
            listOf(MediaAsset(asset.id, asset.name, asset.kind, asset.durationSec, asset.aspectLabel, asset.colorSeedHex)),
            showConfirmation = false
        )
        val clampedIn = inSec.coerceIn(0.0, (asset.durationSec - 0.3).coerceAtLeast(0.0))
        val clampedOut = if (asset.kind == MediaKind.IMAGE) asset.durationSec else outSec.coerceIn(clampedIn + 0.3, asset.durationSec)
        val dur = (clampedOut - clampedIn).coerceAtLeast(0.3)
        executeCommand(if (asOverlay) "Add Overlay Range" else "Add Range ${asset.name}") { tracks, clips ->
            val newTracks = tracks.toMutableList()
            val targetTrack = if (asOverlay && asset.kind != MediaKind.AUDIO) {
                val idx = (newTracks.maxOfOrNull { it.index } ?: 0) + 1
                Track("t-ov-${++seq}", TrackType.OVERLAY, "Overlay $idx", idx).also { newTracks.add(it) }
            } else {
                val tType = if (asset.kind == MediaKind.AUDIO) TrackType.AUDIO else TrackType.VIDEO
                newTracks.firstOrNull { it.type == tType } ?: run {
                    val idx = (newTracks.maxOfOrNull { it.index } ?: 0) + 1
                    Track("t-${tType.name.lowercase()}-${++seq}", tType, tType.name.lowercase().replaceFirstChar { it.uppercase() }, idx)
                        .also { newTracks.add(it) }
                }
            }
            val startSec = if (asOverlay) playheadSec else {
                clips.filter { it.trackId == targetTrack.id }.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0
            }
            val clipKind = when (asset.kind) {
                MediaKind.VIDEO -> ClipKind.VIDEO
                MediaKind.IMAGE -> ClipKind.IMAGE
                MediaKind.AUDIO -> ClipKind.AUDIO
            }
            val clip = Clip(
                id = "c-${++seq}",
                trackId = targetTrack.id,
                mediaAssetId = asset.id,
                kind = clipKind,
                name = asset.name,
                startTimeSec = startSec,
                durationSec = dur,
                trimStartSec = if (asset.kind == MediaKind.IMAGE) 0.0 else clampedIn,
                mediaDurationSec = asset.durationSec,
                scale = if (asOverlay) 0.55f else 1.0f,
                colorSeedHex = asset.colorSeedHex,
                aspectLabel = asset.aspectLabel
            )
            selectedClipId = clip.id
            newTracks to (clips + clip)
        }
        sourceRangeAsset = null
        pendingLongVideoImport = null
        activeSheet = EditorSheet.NONE
        isOverlayToolbarOpen = false
        showToast("Added ${formatPreciseTimecode(dur)} range")
    }

    data class PendingLongVideoImport(
        val asset: MediaAsset,
        val asOverlay: Boolean,
        val remainingAssets: List<MediaAsset>,
        val fileSizeBytes: Long,
        val isBlockedExtreme: Boolean,
        val reason: String
    )

    fun trimPendingLongImport() {
        val pending = pendingLongVideoImport ?: return
        val a = pending.asset
        pendingImportAsOverlay = pending.asOverlay
        pendingLongVideoImport = null
        sourceRangeAsset = com.clypra.mobile.prototype.model.ProjectMediaAsset(
            id = a.id,
            name = a.name,
            kind = a.kind,
            durationSec = a.durationSec.coerceAtLeast(0.3),
            aspectLabel = a.aspectLabel,
            colorSeedHex = a.colorSeedHex
        )
    }

    fun importPendingLongImportWithProxy() {
        val pending = pendingLongVideoImport ?: return
        if (pending.isBlockedExtreme) return
        proxyEditingEnabled = true
        val batch = listOf(pending.asset) + pending.remainingAssets
        val ov = pending.asOverlay
        pendingLongVideoImport = null
        importMediaAssets(batch, asOverlay = ov, bypassLongVideoCheck = true)
        showToast("Proxy Editing ON for smooth playback")
    }

    fun dismissPendingLongImport() {
        pendingLongVideoImport = null
    }

    fun importMediaAssets(assets: List<MediaAsset>, asOverlay: Boolean, bypassLongVideoCheck: Boolean = false) {
        val valid = assets.filterNot { it.isCorrupt }
        val corruptCount = assets.size - valid.size
        if (valid.isEmpty()) {
            showToast("Unsupported or corrupted media file")
            return
        }
        if (!bypassLongVideoCheck) {
            for ((idx, candidate) in valid.withIndex()) {
                if (candidate.kind != MediaKind.VIDEO) continue
                val bytes = if (candidate.id.startsWith("/")) {
                    runCatching { java.io.File(candidate.id).length() }.getOrDefault(0L)
                } else 0L
                val advice = TimelineRules.evaluateVideoImport(candidate.durationSec, bytes)
                if (advice !is TimelineRules.VideoImportAdvice.Allow) {
                    if (idx > 0) {
                        importMediaAssets(valid.subList(0, idx), asOverlay = asOverlay, bypassLongVideoCheck = true)
                    }
                    val isExtreme = advice is TimelineRules.VideoImportAdvice.BlockExtreme
                    val reason = when (advice) {
                        is TimelineRules.VideoImportAdvice.BlockExtreme -> advice.reason
                        is TimelineRules.VideoImportAdvice.WarnLong -> advice.reason
                        else -> ""
                    }
                    pendingLongVideoImport = PendingLongVideoImport(
                        asset = candidate,
                        asOverlay = asOverlay,
                        remainingAssets = valid.subList(idx + 1, valid.size),
                        fileSizeBytes = bytes,
                        isBlockedExtreme = isExtreme,
                        reason = reason
                    )
                    return
                }
            }
        }
        saveAssetsToBin(valid, showConfirmation = false)
        executeCommand(if (asOverlay) "Add ${valid.size} Overlay(s)" else "Import ${valid.size} Clip(s)") { tracks, clips ->
            val newTracks = tracks.toMutableList()
            val newClips = clips.toMutableList()
            for (asset in valid) {
                val trackType = when {
                    asset.kind == MediaKind.AUDIO -> TrackType.AUDIO
                    asOverlay -> TrackType.OVERLAY
                    else -> TrackType.VIDEO
                }
                val targetTrack = if (asOverlay && asset.kind != MediaKind.AUDIO) {
                    val idx = (newTracks.maxOfOrNull { it.index } ?: 0) + 1
                    val created = Track("t-ov-${++seq}", TrackType.OVERLAY, "Overlay $idx", idx)
                    newTracks.add(created)
                    created
                } else {
                    newTracks.firstOrNull { it.type == trackType } ?: run {
                        val idx = (newTracks.maxOfOrNull { it.index } ?: 0) + 1
                        val created = Track("t-${trackType.name.lowercase()}-${++seq}", trackType, trackType.name.lowercase().replaceFirstChar { it.uppercase() }, idx)
                        newTracks.add(created)
                        created
                    }
                }
                val startSec = if (asOverlay) playheadSec else {
                    newClips.filter { it.trackId == targetTrack.id }.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0
                }
                val clipKind = when (asset.kind) {
                    MediaKind.VIDEO -> ClipKind.VIDEO
                    MediaKind.IMAGE -> ClipKind.IMAGE
                    MediaKind.AUDIO -> ClipKind.AUDIO
                }
                val createdClip = Clip(
                    id = "c-${++seq}",
                    trackId = targetTrack.id,
                    mediaAssetId = asset.id,
                    kind = clipKind,
                    name = asset.name,
                    startTimeSec = startSec,
                    durationSec = asset.durationSec,
                    mediaDurationSec = asset.durationSec,
                    scale = if (asOverlay) 0.55f else 1.0f,
                    colorSeedHex = asset.colorSeedHex,
                    aspectLabel = asset.aspectLabel
                )
                newClips.add(createdClip)
                selectedClipId = createdClip.id
            }
            newTracks to newClips
        }
        activeSheet = EditorSheet.NONE
        isOverlayToolbarOpen = false
        if (corruptCount > 0) {
            showToast("Imported ${valid.size} clip(s); skipped $corruptCount corrupt file")
        }
    }

    fun splitSelectedClip() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        val minDur = TimelineRules.minClipDuration(proj.fps)
        val splitOffset = playheadSec - clip.startTimeSec
        if (splitOffset < minDur || splitOffset > clip.durationSec - minDur) {
            showToast("Move playhead inside clip to split")
            return
        }
        val sourceOffset = splitOffset * max(0.1, clip.speed.toDouble())
        executeCommand("Split ${clip.name}", flashClipId = clip.id) { tracks, clips ->
            val left = clip.copy(durationSec = splitOffset)
            val right = clip.copy(
                id = "c-${++seq}",
                startTimeSec = clip.startTimeSec + splitOffset,
                durationSec = clip.durationSec - splitOffset,
                trimStartSec = clip.trimStartSec + sourceOffset
            )
            val updated = clips.flatMap { if (it.id == clip.id) listOf(left, right) else listOf(it) }
            selectedClipId = right.id
            tracks to updated
        }
    }

    fun splitAllAtPlayhead() {
        val proj = activeProject ?: return
        val minDur = TimelineRules.minClipDuration(proj.fps)
        val targetIds = proj.clips.filter { c ->
            !TimelineRules.isTrackLocked(c.trackId, proj.tracks) &&
                (playheadSec - c.startTimeSec) >= minDur &&
                (playheadSec - c.startTimeSec) <= c.durationSec - minDur
        }.mapTo(HashSet()) { it.id }
        if (targetIds.isEmpty()) {
            showToast("Nothing unlocked under playhead to split")
            return
        }
        executeCommand("Split All at Playhead") { tracks, clips ->
            val updated = clips.flatMap { c ->
                if (c.id !in targetIds) listOf(c)
                else {
                    val off = playheadSec - c.startTimeSec
                    val srcOff = off * max(0.1, c.speed.toDouble())
                    listOf(
                        c.copy(durationSec = off),
                        c.copy(
                            id = "c-${++seq}",
                            startTimeSec = c.startTimeSec + off,
                            durationSec = c.durationSec - off,
                            trimStartSec = c.trimStartSec + srcOff
                        )
                    )
                }
            }
            tracks to updated
        }
        showToast("Split ${targetIds.size} clip(s)")
    }

    fun deleteSelectedClip() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        val doRipple = rippleEditEnabled
        val primaryId = TimelineRules.primaryVideoTrackId(proj.tracks)
        executeCommand(if (doRipple) "Ripple Delete ${clip.name}" else "Delete ${clip.name}") { tracks, clips ->
            var nextClips = clips.filterNot { it.id == clip.id }
            if (doRipple) {
                nextClips = nextClips.map { c ->
                    if (c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.EPSILON) {
                        c.copy(startTimeSec = max(0.0, c.startTimeSec - clip.durationSec))
                    } else c
                }
                if (clip.trackId == primaryId) {
                    nextClips = TimelineRules.applyMainTrackFollow(tracks, nextClips, clip.trackId, clip.startTimeSec, clip.durationSec)
                }
            }
            val nextTracks = TimelineRules.pruneEmptySecondaryTracks(tracks, nextClips)
            nextTracks to nextClips
        }
        selectedClipId = null
        showToast(if (doRipple) "Ripple deleted" else "Clip deleted", canUndo = true)
    }

    fun rippleDeleteSelectedClip() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        val primaryId = TimelineRules.primaryVideoTrackId(proj.tracks)
        executeCommand("Ripple Delete ${clip.name}") { tracks, clips ->
            var nextClips = clips.filterNot { it.id == clip.id }.map { c ->
                if (c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.EPSILON) {
                    c.copy(startTimeSec = max(0.0, c.startTimeSec - clip.durationSec))
                } else c
            }
            if (clip.trackId == primaryId) {
                nextClips = TimelineRules.applyMainTrackFollow(tracks, nextClips, clip.trackId, clip.startTimeSec, clip.durationSec)
            }
            val nextTracks = TimelineRules.pruneEmptySecondaryTracks(tracks, nextClips)
            nextTracks to nextClips
        }
        selectedClipId = null
        showToast("Ripple deleted", canUndo = true)
    }

    fun duplicateSelectedClip(toOverlay: Boolean) {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (!toOverlay && TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        var createdDupId: String? = null
        var seekToDup: Double? = null
        executeCommand(if (toOverlay) "Stack ${clip.name}" else "Duplicate ${clip.name}") { tracks, clips ->
            val newTracks = tracks.toMutableList()
            val isTextOrCaption = clip.kind == ClipKind.TEXT || clip.kind == ClipKind.CAPTION
            val targetTrackId: String
            val startAt: Double
            val nextOffX: Float
            val nextOffY: Float
            if (toOverlay) {
                if (!TimelineRules.isTrackCompatible(clip.kind, TrackType.OVERLAY)) {
                    return@executeCommand tracks to clips
                }
                val idx = (newTracks.maxOfOrNull { it.index } ?: 0) + 1
                val created = Track("t-ov-${++seq}", TrackType.OVERLAY, "Overlay $idx", idx)
                newTracks.add(created)
                targetTrackId = created.id
                startAt = clip.startTimeSec
                nextOffX = clip.offsetX + if (clip.offsetX > 0.25f) -0.05f else 0.05f
                nextOffY = clip.offsetY + if (clip.offsetY > 0.25f) -0.05f else 0.05f
            } else if (isTextOrCaption) {
                // Keep duplicated text/caption at the SAME timestamp on a fresh compatible layer above
                // and gently offset so both elements stay visible, distinct, and immediately editable.
                val trackType = if (clip.kind == ClipKind.CAPTION) TrackType.CAPTION else TrackType.TEXT
                val idx = (newTracks.maxOfOrNull { it.index } ?: 0) + 1
                val prefix = if (clip.kind == ClipKind.CAPTION) "t-cap" else "t-txt"
                val namePrefix = if (clip.kind == ClipKind.CAPTION) "Captions" else "Text"
                val created = Track("$prefix-${++seq}", trackType, "$namePrefix $idx", idx)
                newTracks.add(created)
                targetTrackId = created.id
                startAt = clip.startTimeSec
                nextOffX = (clip.offsetX + if (clip.offsetX > 0.22f) -0.06f else 0.06f).coerceIn(-0.42f, 0.42f)
                nextOffY = (clip.offsetY + if (clip.offsetY > 0.22f) -0.06f else 0.06f).coerceIn(-0.42f, 0.42f)
            } else {
                targetTrackId = clip.trackId
                startAt = clips.filter { it.trackId == clip.trackId }.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0
                nextOffX = clip.offsetX
                nextOffY = clip.offsetY
                seekToDup = startAt
            }
            val dupId = "c-${++seq}-${java.util.UUID.randomUUID().toString().take(4)}"
            val freshKeyframes = clip.keyframes.map { kf ->
                kf.copy(id = "kf-${java.util.UUID.randomUUID().toString().take(8)}")
            }
            val dup = clip.copy(
                id = dupId,
                trackId = targetTrackId,
                startTimeSec = startAt,
                offsetX = nextOffX,
                offsetY = nextOffY,
                scale = if (toOverlay) 0.55f else clip.scale,
                keyframes = freshKeyframes
            )
            createdDupId = dup.id
            newTracks to (clips + dup)
        }
        createdDupId?.let { selectedClipId = it }
        seekToDup?.let { playheadSec = it }
    }

    fun moveClip(clipId: String, newStartSec: Double, targetTrackIndex: Int) {
        val proj = activeProject ?: return
        val clip = proj.clips.find { it.id == clipId } ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        val requested = proj.tracks.firstOrNull { it.index == targetTrackIndex }
        val snapped = if (scenario.magneticSnapEnabled) {
            TimelineRules.evaluateDragSnap(
                candidateStartSec = newStartSec,
                clipDurationSec = clip.durationSec,
                ignoreClipId = clipId,
                clips = proj.clips,
                tracks = proj.tracks,
                playheadSec = playheadSec,
                sequenceEndSec = proj.totalDurationSec,
                pixelsPerSecond = pixelsPerSecond,
                snapEnabled = true
            ).startTimeSec
        } else max(0.0, newStartSec)

        executeCommand("Move ${clip.name}", flashClipId = clipId) { tracks, clips ->
            val newTracks = tracks.toMutableList()
            val targetTrack = when {
                requested != null && !requested.locked && TimelineRules.isTrackCompatible(clip.kind, requested.type) -> requested
                requested == null && TimelineRules.isTrackCompatible(clip.kind, TrackType.OVERLAY) -> {
                    val ovNum = newTracks.count { it.type == TrackType.OVERLAY } + 1
                    val created = Track("t-ov-${++seq}", TrackType.OVERLAY, "Overlay $ovNum", targetTrackIndex)
                    newTracks.add(created)
                    created
                }
                else -> newTracks.firstOrNull { it.id == clip.trackId && !it.locked } ?: return@executeCommand tracks to clips
            }
            val safeStart = TimelineRules.resolveNonOverlappingStart(snapped, clip.durationSec, targetTrack.id, clipId, clips)
            val updated = clips.map {
                if (it.id == clipId) it.copy(
                    trackId = targetTrack.id,
                    startTimeSec = safeStart,
                    scale = if (targetTrack.type == TrackType.OVERLAY && it.scale >= 0.99f) 0.55f
                    else if (targetTrack.type == TrackType.VIDEO && it.trackId != targetTrack.id) 1.0f
                    else it.scale
                ) else it
            }
            val pruned = TimelineRules.pruneEmptySecondaryTracks(newTracks, updated)
            pruned to updated
        }
    }

    fun trimClip(clipId: String, newStartSec: Double, newDurationSec: Double, newTrimStartSec: Double) {
        val proj = activeProject ?: return
        val clip = proj.clips.find { it.id == clipId } ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        val clamped = TimelineRules.clampTrim(clip, newStartSec, newDurationSec, newTrimStartSec, proj.fps)
        executeCommand("Trim ${clip.name}", flashClipId = clipId) { tracks, clips ->
            tracks to clips.map {
                if (it.id == clipId) it.copy(
                    startTimeSec = clamped.startSec,
                    durationSec = clamped.durationSec,
                    trimStartSec = clamped.trimStartSec
                ) else it
            }
        }
    }

    /** Mirrors desktop `clip.trimStartToPlayhead` (Q key alternative for touch). */
    fun trimStartToPlayhead() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) { showToast("Track is locked"); return }
        val minDur = TimelineRules.minClipDuration(proj.fps)
        val delta = playheadSec - clip.startTimeSec
        if (delta <= 0.02 || delta > clip.durationSec - minDur) {
            showToast("Move playhead inside clip")
            return
        }
        val sourceDelta = delta * max(0.1, clip.speed.toDouble())
        val doRipple = rippleEditEnabled
        val primaryId = TimelineRules.primaryVideoTrackId(proj.tracks)
        executeCommand("Trim Start to Playhead", flashClipId = clip.id) { tracks, clips ->
            var next = clips.map { c ->
                when {
                    c.id == clip.id -> c.copy(
                        startTimeSec = if (doRipple) clip.startTimeSec else clip.startTimeSec + delta,
                        durationSec = clip.durationSec - delta,
                        trimStartSec = clip.trimStartSec + sourceDelta
                    )
                    doRipple && c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.EPSILON ->
                        c.copy(startTimeSec = max(0.0, c.startTimeSec - delta))
                    else -> c
                }
            }
            if (doRipple && clip.trackId == primaryId) {
                next = TimelineRules.applyMainTrackFollow(tracks, next, clip.trackId, clip.startTimeSec, delta)
            }
            tracks to next
        }
        if (doRipple) playheadSec = clip.startTimeSec
    }

    /** Mirrors desktop `clip.trimEndToPlayhead` (W key alternative for touch). */
    fun trimEndToPlayhead() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) { showToast("Track is locked"); return }
        val minDur = TimelineRules.minClipDuration(proj.fps)
        val newDur = playheadSec - clip.startTimeSec
        if (newDur < minDur || newDur >= clip.durationSec - 0.02) {
            showToast("Move playhead inside clip")
            return
        }
        val removed = clip.durationSec - newDur
        val doRipple = rippleEditEnabled
        val primaryId = TimelineRules.primaryVideoTrackId(proj.tracks)
        executeCommand("Trim End to Playhead", flashClipId = clip.id) { tracks, clips ->
            var next = clips.map { c ->
                when {
                    c.id == clip.id -> c.copy(durationSec = newDur)
                    doRipple && c.trackId == clip.trackId && c.startTimeSec >= clip.startTimeSec + clip.durationSec - TimelineRules.EPSILON ->
                        c.copy(startTimeSec = max(0.0, c.startTimeSec - removed))
                    else -> c
                }
            }
            if (doRipple && clip.trackId == primaryId) {
                next = TimelineRules.applyMainTrackFollow(tracks, next, clip.trackId, playheadSec, removed)
            }
            tracks to next
        }
    }

    /** Mirrors desktop `gapEngine.ts` closeGap — shifts later clips left & follows main track. */
    fun closeGap(trackId: String, startSec: Double, durationSec: Double) {
        val proj = activeProject ?: return
        if (TimelineRules.isTrackLocked(trackId, proj.tracks)) { showToast("Track is locked"); return }
        val primaryId = TimelineRules.primaryVideoTrackId(proj.tracks)
        val doFollow = rippleEditEnabled && trackId == primaryId
        executeCommand("Close Gap") { tracks, clips ->
            var next = clips.map { c ->
                if (c.trackId == trackId && c.startTimeSec >= startSec + durationSec - TimelineRules.EPSILON) {
                    c.copy(startTimeSec = max(0.0, c.startTimeSec - durationSec))
                } else c
            }
            if (doFollow) {
                next = TimelineRules.applyMainTrackFollow(tracks, next, trackId, startSec, durationSec)
            }
            tracks to next
        }
        showToast("Gap closed", canUndo = true)
    }

    fun closeAllGaps(trackId: String? = null) {
        val proj = activeProject ?: return
        val targets = (trackId?.let { id -> proj.tracks.filter { it.id == id } } ?: proj.tracks).filter { !it.locked }
        if (targets.isEmpty()) { showToast("Track is locked"); return }
        executeCommand("Close All Gaps") { tracks, clips ->
            var next = clips
            for (t in targets) {
                var cursor = 0.0
                val sorted = next.filter { it.trackId == t.id }.sortedBy { it.startTimeSec }
                val map = HashMap<String, Double>()
                for (c in sorted) {
                    if (abs(c.startTimeSec - cursor) > TimelineRules.EPSILON) {
                        map[c.id] = cursor
                    }
                    cursor += c.durationSec
                }
                if (map.isNotEmpty()) {
                    next = next.map { c -> map[c.id]?.let { c.copy(startTimeSec = it) } ?: c }
                }
            }
            tracks to next
        }
        showToast("All gaps closed", canUndo = true)
    }

    fun joinClipWithNext(clipId: String) {
        val proj = activeProject ?: return
        val clip = proj.clips.find { it.id == clipId } ?: return
        val next = TimelineRules.findJoinableNextClip(clip, proj.clips) ?: run {
            showToast("No adjacent matching clip to join")
            return
        }
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) { showToast("Track is locked"); return }
        executeCommand("Join ${clip.name}", flashClipId = clip.id) { tracks, clips ->
            val merged = clip.copy(durationSec = clip.durationSec + next.durationSec)
            val updated = clips.mapNotNull { c ->
                when (c.id) {
                    clip.id -> merged
                    next.id -> null
                    else -> c
                }
            }
            selectedClipId = merged.id
            tracks to updated
        }
        showToast("Clips joined", canUndo = true)
    }

    fun renameClip(clipId: String, newName: String) {
        val trimmed = newName.trim()
        if (trimmed.isEmpty()) return
        val proj = activeProject ?: return
        val clip = proj.clips.find { it.id == clipId } ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) { showToast("Track is locked"); return }
        executeCommand("Rename Clip") { tracks, clips ->
            tracks to clips.map { if (it.id == clipId) it.copy(name = trimmed) else it }
        }
    }

    fun deleteAllClipsOnTrack(trackId: String) {
        val proj = activeProject ?: return
        if (TimelineRules.isTrackLocked(trackId, proj.tracks)) { showToast("Track is locked"); return }
        executeCommand("Clear Track") { tracks, clips ->
            val nextClips = clips.filterNot { it.trackId == trackId }
            val nextTracks = TimelineRules.pruneEmptySecondaryTracks(tracks, nextClips)
            nextTracks to nextClips
        }
        selectedClipId = null
        showToast("Track cleared", canUndo = true)
    }

    fun toggleRippleEdit() {
        rippleEditEnabled = !rippleEditEnabled
        showToast(if (rippleEditEnabled) "Ripple edit ON" else "Ripple edit OFF")
    }

    fun toggleMagneticSnap() {
        scenario = scenario.copy(magneticSnapEnabled = !scenario.magneticSnapEnabled)
        showToast(if (scenario.magneticSnapEnabled) "Magnetic snap ON" else "Magnetic snap OFF")
    }

    fun cycleSelectedSpeed() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) { showToast("Track is locked"); return }
        val next = when (clip.speed) {
            1.0f -> 1.5f
            1.5f -> 2.0f
            2.0f -> 0.5f
            else -> 1.0f
        }
        executeCommand("Speed ${next}x", flashClipId = clip.id) { tracks, clips ->
            tracks to clips.map { if (it.id == clip.id) it.copy(speed = next) else it }
        }
        showToast("Speed set to ${next}x")
    }

    fun toggleTrackMute(trackId: String) {
        val proj = activeProject ?: return
        executeCommand("Toggle Track Mute") { tracks, clips ->
            tracks.map { if (it.id == trackId) it.copy(muted = !it.muted) else it } to clips
        }
    }

    fun toggleTrackLock(trackId: String) {
        executeCommand("Toggle Track Lock") { tracks, clips ->
            tracks.map { if (it.id == trackId) it.copy(locked = !it.locked) else it } to clips
        }
    }

    fun toggleTrackVisibility(trackId: String) {
        executeCommand("Toggle Track Visibility") { tracks, clips ->
            tracks.map { if (it.id == trackId) it.copy(hidden = !it.hidden) else it } to clips
        }
    }

    fun toggleSelectedMute() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) { showToast("Track is locked"); return }
        val nextVol = if (clip.volume > 0f) 0f else 1f
        executeCommand(if (nextVol == 0f) "Mute Clip" else "Unmute Clip", flashClipId = clip.id) { tracks, clips ->
            tracks to clips.map { if (it.id == clip.id) it.copy(volume = nextVol) else it }
        }
    }

    fun toggleKeyframeAtPlayhead() {
        val proj = activeProject ?: return
        val clip = selectedClip ?: return
        if (TimelineRules.isTrackLocked(clip.trackId, proj.tracks)) { showToast("Track is locked"); return }
        val offset = (playheadSec - clip.startTimeSec).coerceIn(0.0, clip.durationSec)
        val existing = clip.keyframes.find { abs(it.timeOffsetSec - offset) < 0.15 }
        executeCommand(if (existing != null) "Remove Keyframe" else "Add Keyframe", flashClipId = clip.id) { tracks, clips ->
            val updated = clips.map { c ->
                if (c.id == clip.id) {
                    val kfs = if (existing != null) c.keyframes.filterNot { it.id == existing.id }
                    else c.keyframes + Keyframe("kf-${++seq}", offset, "scale", c.scale)
                    c.copy(keyframes = kfs)
                } else c
            }
            tracks to updated
        }
        showToast(if (existing != null) "Keyframe removed" else "Keyframe added at ${formatTimecode(playheadSec)}")
    }

    fun upsertStyledTextClip(
        editingClipId: String? = null,
        text: String,
        subtitle: String = "",
        styleLabel: String = "Plain",
        colorHex: Long = 0xFFFFFFFF,
        bgEnabled: Boolean = false,
        fontSize: Float = 22f,
        align: String = "center",
        valign: String = "center",
        letterSpacing: Float = 0f,
        strokeWidth: Float = 0f,
        strokeColorHex: Long = 0xFF000000,
        bgOpacity: Float = 0.78f,
        bgRadius: Float = 8f,
        effectStyle: String = "none",
        templateId: String? = null,
        textTemplateSpecJson: String? = null,
        textTemplateControlsJson: String? = null,
        textEffectSpecJson: String? = null,
        revisionId: String? = null,
        contentHash: String? = null,
        durationSecOverride: Double? = null
    ) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        if (editingClipId != null && activeProject?.clips?.any { it.id == editingClipId } == true) {
            executeCommand("Edit Text", flashClipId = editingClipId) { tracks, clips ->
                tracks to clips.map { c ->
                    if (c.id == editingClipId) c.copy(
                        name = trimmed,
                        textContent = trimmed,
                        textSubtitle = subtitle,
                        textStyle = styleLabel,
                        textColorHex = colorHex,
                        textBgEnabled = bgEnabled,
                        textFontSize = fontSize,
                        textAlign = align,
                        textValign = valign,
                        textLetterSpacing = letterSpacing,
                        textStrokeWidth = strokeWidth,
                        textStrokeColorHex = strokeColorHex,
                        textBgOpacity = bgOpacity,
                        textBgRadius = bgRadius,
                        textEffectStyle = effectStyle,
                        textTemplateId = templateId,
                        textTemplateSpecJson = textTemplateSpecJson,
                        textTemplateControlsJson = textTemplateControlsJson,
                        textEffectSpecJson = textEffectSpecJson,
                        catalogRevisionId = revisionId ?: c.catalogRevisionId,
                        catalogContentHash = contentHash ?: c.catalogContentHash
                    ) else c
                }
            }
            activeSheet = EditorSheet.NONE
            showToast("Updated text")
            return
        }
        val targetDur = (durationSecOverride ?: 3.5).coerceAtLeast(0.5)
        executeCommand(if (templateId != null) "Add Text Template" else "Add Text") { tracks, clips ->
            val (track, newTracks) = TimelineRules.resolveInsertTrack(
                trackType = TrackType.TEXT,
                startSec = playheadSec,
                durationSec = targetDur,
                tracks = tracks,
                clips = clips,
                makeId = { "t-text-${++seq}" }
            )
            val created = Clip(
                id = "c-${++seq}",
                trackId = track.id,
                mediaAssetId = null,
                kind = ClipKind.TEXT,
                name = trimmed,
                startTimeSec = playheadSec,
                durationSec = targetDur,
                mediaDurationSec = targetDur,
                textContent = trimmed,
                textStyle = styleLabel,
                textColorHex = colorHex,
                textBgEnabled = bgEnabled,
                textFontSize = fontSize,
                textAlign = align,
                textValign = valign,
                textLetterSpacing = letterSpacing,
                textStrokeWidth = strokeWidth,
                textStrokeColorHex = strokeColorHex,
                textBgOpacity = bgOpacity,
                textBgRadius = bgRadius,
                textEffectStyle = effectStyle,
                textSubtitle = subtitle,
                textTemplateId = templateId,
                textTemplateSpecJson = textTemplateSpecJson,
                textTemplateControlsJson = textTemplateControlsJson,
                textEffectSpecJson = textEffectSpecJson,
                catalogRevisionId = revisionId,
                catalogContentHash = contentHash,
                colorSeedHex = if (templateId != null) 0xFF254E70 else 0xFF5C3D1E
            )
            selectedClipId = created.id
            newTracks to (clips + created)
        }
        activeSheet = EditorSheet.NONE
        showToast(if (templateId != null) "Added template" else "Added text")
    }

    fun addTextOrCaption(content: String, style: String, isCaption: Boolean) {
        val trimmed = content.trim()
        if (trimmed.isEmpty()) return
        val trackType = if (isCaption) TrackType.CAPTION else TrackType.TEXT
        val clipKind = if (isCaption) ClipKind.CAPTION else ClipKind.TEXT
        executeCommand(if (isCaption) "Add Caption" else "Add Text") { tracks, clips ->
            val (track, newTracks) = TimelineRules.resolveInsertTrack(
                trackType = trackType,
                startSec = playheadSec,
                durationSec = 3.5,
                tracks = tracks,
                clips = clips,
                makeId = { "t-${trackType.name.lowercase()}-${++seq}" }
            )
            val created = Clip(
                id = "c-${++seq}",
                trackId = track.id,
                mediaAssetId = null,
                kind = clipKind,
                name = trimmed,
                startTimeSec = playheadSec,
                durationSec = 3.5,
                textContent = trimmed,
                textStyle = style,
                colorSeedHex = if (isCaption) 0xFF4B2E4D else 0xFF5C3D1E
            )
            selectedClipId = created.id
            newTracks to (clips + created)
        }
        activeSheet = EditorSheet.NONE
    }

    fun importCaptionCues(
        cues: List<SubtitleCue>,
        styleLabel: String,
        styleJson: String?,
        revisionId: String? = null,
        contentHash: String? = null,
        replaceExisting: Boolean = false,
        kineticTemplateJson: String? = null
    ) {
        if (cues.isEmpty()) return
        executeCommand(if (replaceExisting) "Replace Captions" else "Import Captions") { tracks, clips ->
            val newTracks = tracks.toMutableList()
            val track = newTracks.firstOrNull { it.type == TrackType.CAPTION }
                ?: Track(id = "t-cap-${++seq}", type = TrackType.CAPTION, name = "Captions", index = newTracks.size).also {
                    newTracks.add(it)
                }
            val nextClips = (if (replaceExisting) clips.filter { it.kind != ClipKind.CAPTION } else clips).toMutableList()
            var firstId: String? = null
            val sortedCues = cues.sortedBy { it.startSec }
            sortedCues.forEachIndexed { idx, cue ->
                val txt = cue.text.trim()
                if (txt.isEmpty()) return@forEachIndexed
                val cueStart = cue.startSec.coerceAtLeast(0.0)
                val nextStart = if (idx + 1 < sortedCues.size) sortedCues[idx + 1].startSec.coerceAtLeast(cueStart) else Double.POSITIVE_INFINITY
                val clampedEnd = cue.endSec.coerceAtLeast(cueStart + 0.08).coerceAtMost(nextStart)
                if (clampedEnd <= cueStart) return@forEachIndexed
                val dur = (clampedEnd - cueStart).coerceAtLeast(0.08)
                val cid = "c-${++seq}"
                if (firstId == null) firstId = cid
                nextClips.add(
                    Clip(
                        id = cid,
                        trackId = track.id,
                        mediaAssetId = null,
                        kind = ClipKind.CAPTION,
                        name = txt.take(24),
                        startTimeSec = cueStart,
                        durationSec = dur,
                        mediaDurationSec = dur,
                        offsetY = 0.32f,
                        colorSeedHex = 0xFF3A2E5C,
                        textContent = txt,
                        textStyle = styleLabel,
                        captionStyleJson = styleJson,
                        captionWordsJson = com.clypra.mobile.prototype.model.SubtitleTools.encodeWordTimings(cue.words),
                        textTemplateId = if (kineticTemplateJson == null) null else "kinetic-intro-pop-v1",
                        textTemplateSpecJson = kineticTemplateJson,
                        textTemplateControlsJson = if (kineticTemplateJson == null) null else "{}",
                        catalogRevisionId = revisionId,
                        catalogContentHash = contentHash
                    )
                )
            }
            // Enforce strict non-overlap across the entire caption track (even across multiple imports).
            val capIndices = nextClips.indices
                .filter { nextClips[it].kind == ClipKind.CAPTION && nextClips[it].trackId == track.id }
                .sortedBy { nextClips[it].startTimeSec }
            for (k in 0 until (capIndices.size - 1)) {
                val i = capIndices[k]
                val j = capIndices[k + 1]
                val maxEnd = nextClips[j].startTimeSec
                val cur = nextClips[i]
                if (cur.startTimeSec + cur.durationSec > maxEnd) {
                    val clampedDur = (maxEnd - cur.startTimeSec).coerceAtLeast(0.04)
                    nextClips[i] = cur.copy(durationSec = clampedDur, mediaDurationSec = clampedDur)
                }
            }
            if (firstId != null) selectedClipId = firstId
            newTracks to nextClips
        }
        showToast("Imported ${cues.size} caption${if (cues.size == 1) "" else "s"}")
    }

    fun updateCaptionCue(
        clipId: String?,
        text: String?,
        styleLabel: String?,
        styleJson: String?,
        applyStyleToAll: Boolean,
        revisionId: String? = null,
        contentHash: String? = null,
        kineticTemplateJson: String? = null
    ) {
        executeCommand(if (applyStyleToAll) "Style All Captions" else "Edit Caption") { tracks, clips ->
            tracks to clips.map { c ->
                if (c.kind != ClipKind.CAPTION) return@map c
                var next = c
                if (c.id == clipId && !text.isNullOrBlank()) {
                    val t = text.trim()
                    val changed = t != next.textContent
                    next = next.copy(
                        textContent = t,
                        name = t.take(24),
                        captionWordsJson = if (changed) null else next.captionWordsJson
                    )
                }
                if (c.id == clipId || applyStyleToAll) {
                    next = next.copy(
                        textStyle = styleLabel ?: next.textStyle,
                        captionStyleJson = styleJson ?: next.captionStyleJson,
                        textTemplateSpecJson = kineticTemplateJson,
                        textTemplateId = if (kineticTemplateJson == null) next.textTemplateId else "kinetic-intro-pop-v1",
                        textTemplateControlsJson = if (kineticTemplateJson == null) next.textTemplateControlsJson else "{}",
                        catalogRevisionId = revisionId ?: next.catalogRevisionId,
                        catalogContentHash = contentHash ?: next.catalogContentHash
                    )
                }
                next
            }
        }
        showToast(if (applyStyleToAll) "Updated all captions" else "Updated caption")
    }

    fun splitCaptionCue(clipId: String) {
        val proj = activeProject ?: return
        val target = proj.clips.firstOrNull { it.id == clipId && it.kind == ClipKind.CAPTION } ?: return
        if (TimelineRules.isTrackLocked(target.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        val words = target.textContent.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        val mid = (words.size / 2).coerceAtLeast(1)
        val halfDur = (target.durationSec * 0.5).coerceAtLeast(0.08)
        val rem = (target.durationSec - halfDur).coerceAtLeast(0.08)
        val firstText = if (words.size >= 2) words.subList(0, mid).joinToString(" ") else target.textContent
        val secondText = if (words.size >= 2) words.subList(mid, words.size).joinToString(" ") else target.textContent
        executeCommand("Split Caption") { tracks, clips ->
            val out = mutableListOf<Clip>()
            clips.forEach { c ->
                if (c.id == clipId) {
                    out.add(c.copy(durationSec = halfDur, mediaDurationSec = halfDur, textContent = firstText, name = firstText.take(24), captionWordsJson = null))
                    out.add(c.copy(id = "c-${++seq}", startTimeSec = c.startTimeSec + halfDur, durationSec = rem, mediaDurationSec = rem, textContent = secondText, name = secondText.take(24), captionWordsJson = null))
                } else out.add(c)
            }
            tracks to out
        }
    }

    fun mergeCaptionWithNext(clipId: String) {
        val proj = activeProject ?: return
        val sorted = proj.clips.filter { it.kind == ClipKind.CAPTION }.sortedBy { it.startTimeSec }
        val idx = sorted.indexOfFirst { it.id == clipId }
        if (idx < 0 || idx + 1 >= sorted.size) return
        val cur = sorted[idx]
        val nxt = sorted[idx + 1]
        if (TimelineRules.isTrackLocked(cur.trackId, proj.tracks) ||
            TimelineRules.isTrackLocked(nxt.trackId, proj.tracks)) {
            showToast("Track is locked")
            return
        }
        val mergedText = "${cur.textContent} ${nxt.textContent}".trim()
        val afterEnd = if (idx + 2 < sorted.size) sorted[idx + 2].startTimeSec else Double.POSITIVE_INFINITY
        val mergedEnd = maxOf(cur.startTimeSec + cur.durationSec, nxt.startTimeSec + nxt.durationSec).coerceAtMost(afterEnd)
        val newDur = (mergedEnd - cur.startTimeSec).coerceAtLeast(0.08)
        executeCommand("Merge Captions") { tracks, clips ->
            tracks to clips.mapNotNull { c ->
                when (c.id) {
                    nxt.id -> null
                    cur.id -> c.copy(textContent = mergedText, name = mergedText.take(24), durationSec = newDur, mediaDurationSec = newDur, captionWordsJson = null)
                    else -> c
                }
            }
        }
    }

    fun shiftAllCaptions(deltaSec: Double) {
        executeCommand("Shift Captions") { tracks, clips ->
            tracks to clips.map { c ->
                if (c.kind == ClipKind.CAPTION) c.copy(startTimeSec = (c.startTimeSec + deltaSec).coerceAtLeast(0.0)) else c
            }
        }
    }

    fun deleteCaptionCue(clipId: String) {
        executeCommand("Delete Caption") { tracks, clips ->
            if (selectedClipId == clipId) selectedClipId = null
            tracks to clips.filterNot { it.id == clipId }
        }
    }

    fun addVoiceOverClip(durationSec: Double, filePath: String? = null, label: String? = null) {
        val dur = max(0.4, durationSec)
        val clipName = label ?: "Voice-Over ${formatTimecode(dur)}"
        if (filePath != null) {
            saveAssetsToBin(
                listOf(MediaAsset(filePath, clipName, MediaKind.AUDIO, dur, "Audio", 0xFF194D42)),
                showConfirmation = false
            )
        }
        executeCommand("Record Voice-Over") { tracks, clips ->
            val (track, newTracks) = TimelineRules.resolveInsertTrack(
                trackType = TrackType.AUDIO,
                startSec = playheadSec,
                durationSec = dur,
                tracks = tracks,
                clips = clips,
                makeId = { "t-aud-${++seq}" }
            )
            val created = Clip(
                id = "c-${++seq}",
                trackId = track.id,
                mediaAssetId = filePath,
                kind = ClipKind.AUDIO,
                name = clipName,
                startTimeSec = playheadSec,
                durationSec = dur,
                mediaDurationSec = dur,
                colorSeedHex = 0xFF194D42
            )
            selectedClipId = created.id
            newTracks to (clips + created)
        }
    }

    fun fetchCatalog(kind: CatalogKind, includeBuiltIn: Boolean = true): CatalogFetchResult =
        catalogRepo.fetch(kind, effectiveIsOnline, includeBuiltIn = includeBuiltIn)

    suspend fun refreshCatalog(kind: CatalogKind, force: Boolean = false) {
        if (!effectiveIsOnline || !com.clypra.mobile.prototype.model.RemoteCatalogClient.supportsLiveApi(kind)) return
        if (!force && catalogRepo.hasRemote(kind)) return
        isFetchingCatalog = true
        catalogFetchingKind = kind
        catalogFailedKinds = catalogFailedKinds - kind
        try {
            val remote = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                com.clypra.mobile.prototype.model.RemoteCatalogClient.fetchRemoteBlocking(kind)
            }
            if (remote != null) {
                catalogRepo.mergeRemote(kind, remote)
                catalogRevision += 1
            } else {
                catalogFailedKinds = catalogFailedKinds + kind
                catalogRevision += 1
            }
        } finally {
            if (catalogFetchingKind == kind) {
                isFetchingCatalog = false
                catalogFetchingKind = null
            }
        }
    }

    fun updateTransitionDuration(durationSec: Double) {
        val target = selectedClip ?: activeProject?.clips?.firstOrNull { it.kind == ClipKind.VIDEO } ?: return
        val clamped = durationSec.coerceIn(0.2, 2.0)
        executeCommand("Transition Duration") { tracks, clips ->
            tracks to clips.map { if (it.id == target.id) it.copy(transitionDurationSec = clamped) else it }
        }
    }

    fun applyCatalogItem(item: CatalogItem) {
        catalogRepo.markCached(item)
        when (item.kind) {
            CatalogKind.FILTER -> {
                applyFilterClip(
                    preset = item.title,
                    intensity = 1.0f,
                    revisionId = item.revisionId,
                    contentHash = item.contentHash,
                    recordHistory = true
                )
                showToast("Added filter clip: ${item.title}")
            }
            CatalogKind.VIDEO_EFFECT -> {
                val target = selectedClip ?: activeProject?.clips?.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
                if (target == null) {
                    showToast("Add a video or image clip first")
                    return
                }
                updateSelectedColorAndEffect(effectKind = item.title)
                showToast("Applied effect: ${item.title}")
            }
            CatalogKind.BODY_EFFECT -> {
                val target = selectedClip ?: activeProject?.clips?.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
                if (target == null) {
                    showToast("Add a video or image clip first")
                    return
                }
                executeCommand("Body FX ${item.title}", flashClipId = target.id) { tracks, clips ->
                    tracks to clips.map {
                        if (it.id == target.id) it.copy(
                            bodyEffectKind = if (it.bodyEffectKind == item.title) null else item.title,
                            catalogRevisionId = item.revisionId,
                            catalogContentHash = item.contentHash
                        ) else it
                    }
                }
                val cleared = target.bodyEffectKind == item.title
                showToast(if (cleared) "Removed body effect: ${item.title}" else "Applied ${item.title} (on-device matte)")
            }
            CatalogKind.TRANSITION -> {
                val target = selectedClip ?: activeProject?.clips?.firstOrNull { it.kind == ClipKind.VIDEO }
                if (target == null) {
                    showToast("Add a video clip first")
                    return
                }
                executeCommand("Transition ${item.title}", flashClipId = target.id) { tracks, clips ->
                    tracks to clips.map {
                        if (it.id == target.id) it.copy(
                            transitionAfter = item.title,
                            catalogRevisionId = item.revisionId,
                            catalogContentHash = item.contentHash
                        ) else it
                    }
                }
                showToast("Transition: ${item.title}")
            }
            CatalogKind.TEXT_EFFECT -> {
                preferredTextStudioTab = "effects"
                activeSheet = EditorSheet.TEXT
            }
            CatalogKind.TEXT_TEMPLATE -> {
                preferredTextStudioTab = "templates"
                activeSheet = EditorSheet.TEXT
            }
            CatalogKind.CAPTION_STYLE -> {
                activeSheet = EditorSheet.CAPTIONS
            }
            CatalogKind.STICKER -> {
                val urlStr = item.thumbnailUrl
                val ctx = appContext
                if (ctx != null && !urlStr.isNullOrBlank() && urlStr.startsWith("https://")) {
                    // Store applied stickers in filesDir/media/stickers/ (never evictable stickers_cache)
                    // so Clear Cache and 32 MB LRU eviction cannot delete project-referenced stickers offline.
                    val mediaStickersDir = java.io.File(ctx.filesDir, "media/stickers").apply { mkdirs() }
                    val legacyCacheDir = java.io.File(ctx.filesDir, "stickers_cache")
                    val safeId = item.id.replace(Regex("[^a-zA-Z0-9_-]+"), "_")
                    val idHash = java.security.MessageDigest.getInstance("SHA-256")
                        .digest(item.id.toByteArray(Charsets.UTF_8))
                        .take(8)
                        .joinToString("") { "%02x".format(it) }
                    val dst = java.io.File(mediaStickersDir, "$idHash.png")
                    val legacyDst = java.io.File(legacyCacheDir, "$safeId.png")
                    if (!dst.exists() && legacyDst.exists() && legacyDst.length() > 64L) {
                        runCatching {
                            val opts = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
                            android.graphics.BitmapFactory.decodeFile(legacyDst.absolutePath, opts)
                            if (opts.outWidth > 0 && opts.outHeight > 0) {
                                legacyDst.copyTo(dst, overwrite = true)
                            }
                        }
                    }
                    if (dst.exists() && dst.length() > 64L) {
                        importMediaAssets(listOf(MediaAsset(dst.absolutePath, item.title, MediaKind.IMAGE, 3.0, "Sticker", item.colorSeedHex)), asOverlay = true)
                        showToast("Added sticker: ${item.title}")
                    } else if (!effectiveIsOnline) {
                        showToast("Connect online to download sticker assets")
                    } else {
                        showToast("Downloading ${item.title}…")
                        val targetProjectId = activeProjectId
                        val title = item.title
                        val seed = item.colorSeedHex
                        val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
                        Thread {
                            val tmp = java.io.File(mediaStickersDir, "$idHash.${System.nanoTime()}.tmp")
                            val ok = runCatching {
                                val conn = (java.net.URL(urlStr).openConnection() as java.net.HttpURLConnection).apply {
                                    connectTimeout = 8000
                                    readTimeout = 10000
                                    setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                                }
                                val code = conn.responseCode
                                val contentType = conn.contentType?.lowercase().orEmpty()
                                val maxBytes = 16 * 1024 * 1024
                                val bytes = try {
                                    if (code !in 200..299) return@runCatching false
                                    conn.inputStream.use { input ->
                                        val baos = java.io.ByteArrayOutputStream()
                                        val buf = ByteArray(16 * 1024)
                                        var total = 0
                                        while (true) {
                                            val n = input.read(buf)
                                            if (n <= 0) break
                                            total += n
                                            if (total > maxBytes) return@runCatching false
                                            baos.write(buf, 0, n)
                                        }
                                        baos.toByteArray()
                                    }
                                } finally {
                                    conn.disconnect()
                                }
                                if (bytes.size <= 64) return@runCatching false
                                val head = String(bytes, 0, minOf(bytes.size, 128), Charsets.UTF_8).trimStart()
                                val isSvg = contentType.contains("svg") || head.startsWith("<svg") || head.startsWith("<?xml")
                                val outBytes = if (isSvg) {
                                    val bmp = com.clypra.mobile.prototype.ui.components.MiniSvgRenderer.render(bytes, size = 512)
                                        ?: return@runCatching false
                                    try {
                                        java.io.ByteArrayOutputStream().use { pngOut ->
                                            if (!bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, pngOut)) {
                                                return@runCatching false
                                            }
                                            pngOut.toByteArray()
                                        }
                                    } finally {
                                        bmp.recycle()
                                    }
                                } else {
                                    val check = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
                                    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, check)
                                    if (check.outWidth <= 0 || check.outHeight <= 0) return@runCatching false
                                    bytes
                                }
                                java.io.FileOutputStream(tmp).use { fos ->
                                    fos.write(outBytes)
                                    fos.fd.sync()
                                }
                                if (!tmp.renameTo(dst)) {
                                    tmp.copyTo(dst, overwrite = true)
                                    tmp.delete()
                                }
                                true
                            }.getOrElse {
                                tmp.delete()
                                false
                            }
                            if (!ok) tmp.delete()
                            mainHandler.post {
                                if (ok && activeProjectId == targetProjectId) {
                                    importMediaAssets(listOf(MediaAsset(dst.absolutePath, title, MediaKind.IMAGE, 3.0, "Sticker", seed)), asOverlay = true)
                                    showToast("Added sticker: $title")
                                } else if (!ok) {
                                    showToast("Couldn't download sticker — check connection")
                                }
                            }
                        }.start()
                    }
                } else {
                    showToast("Connect online to download sticker assets")
                }
            }
            CatalogKind.AUDIO -> {
                if (item.id.startsWith("/") && java.io.File(item.id).exists()) {
                    importMediaAssets(listOf(MediaAsset(item.id, item.title, MediaKind.AUDIO, item.durationSec ?: 15.0, "Audio", item.colorSeedHex)), asOverlay = false)
                } else {
                    activeSheet = EditorSheet.AUDIO
                    showToast("Import audio or record Voice-Over")
                }
            }
            CatalogKind.STOCK_CLIP -> {
                showToast("Import clips from Photos or Files")
            }
            CatalogKind.TEXT_ANIMATION, CatalogKind.MEDIA_ANIMATION -> {
                val clips = activeProject?.clips.orEmpty()
                if (clips.isNotEmpty()) {
                    if (selectedClip == null) {
                        selectedClipId = clips.firstOrNull {
                            if (item.kind == CatalogKind.TEXT_ANIMATION) it.kind == ClipKind.TEXT || it.kind == ClipKind.CAPTION
                            else it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE
                        }?.id ?: clips.firstOrNull()?.id
                    }
                    activeSheet = EditorSheet.ANIMATION
                } else {
                    showToast("Add a clip to apply animations")
                }
            }
        }
    }

    fun updateSelectedTransform(
        offsetX: Float? = null,
        offsetY: Float? = null,
        scale: Float? = null,
        rotationDeg: Float? = null,
        opacity: Float? = null,
        flipX: Boolean? = null,
        flipY: Boolean? = null,
        blendMode: String? = null,
        fitMode: String? = null,
        label: String = "Transform Clip"
    ) {
        val target = selectedClip ?: return
        executeCommand(label, flashClipId = target.id) { tracks, clips ->
            tracks to clips.map { c ->
                if (c.id == target.id) {
                    val nx = (offsetX ?: c.offsetX).let { if (it.isFinite()) it.coerceIn(-4.0f, 4.0f) else c.offsetX }
                    val ny = (offsetY ?: c.offsetY).let { if (it.isFinite()) it.coerceIn(-4.0f, 4.0f) else c.offsetY }
                    val ns = (scale ?: c.scale).coerceIn(0.25f, 3.0f)
                    val nr = rotationDeg ?: c.rotationDeg
                    val no = (opacity ?: c.opacity).coerceIn(0.0f, 1.0f)
                    val updatedKfs = if (c.keyframes.isNotEmpty()) {
                        val localOffset = (playheadSec - c.startTimeSec).coerceIn(0.0, c.durationSec)
                        val mut = c.keyframes.toMutableList()
                        fun upsert(prop: String, v: Float) {
                            val idx = mut.indexOfFirst { it.property == prop && abs(it.timeOffsetSec - localOffset) < 0.08 }
                            if (idx >= 0) mut[idx] = mut[idx].copy(value = v)
                            else if (mut.any { it.property == prop } || prop == "scale") {
                                mut.add(Keyframe("kf-${++seq}", localOffset, prop, v))
                            }
                        }
                        if (scale != null) upsert("scale", ns)
                        if (offsetX != null) upsert("offsetX", nx)
                        if (offsetY != null) upsert("offsetY", ny)
                        if (rotationDeg != null) upsert("rotationDeg", nr)
                        if (opacity != null) upsert("opacity", no)
                        mut
                    } else c.keyframes
                    c.copy(
                        offsetX = nx,
                        offsetY = ny,
                        scale = ns,
                        rotationDeg = nr,
                        opacity = no,
                        flipX = flipX ?: c.flipX,
                        flipY = flipY ?: c.flipY,
                        blendMode = blendMode ?: c.blendMode,
                        fitMode = fitMode ?: c.fitMode,
                        keyframes = updatedKfs
                    )
                } else c
            }
        }
    }

    fun cycleProjectAspectRatio() {
        val current = activeProject ?: return
        val order = listOf("9:16", "4:5", "16:9", "1:1", "21:9")
        val nextRatio = order[(order.indexOf(current.aspectRatio) + 1) % order.size]
        val (newW, newH) = when (nextRatio) {
            "16:9" -> 1920 to 1080
            "4:5" -> 1080 to 1350
            "1:1" -> 1080 to 1080
            "21:9" -> 2520 to 1080
            else -> 1080 to 1920
        }
        // Mirror desktop refitClipsForCanvasChange: preserve each clip's stored fitMode
        // while scaling normalized offsets cleanly across the canvas switch.
        val refittedClips = current.clips.map { c ->
            c.copy(
                offsetX = (c.offsetX * (current.width.toFloat() / newW.toFloat())).coerceIn(-4.0f, 4.0f),
                offsetY = (c.offsetY * (current.height.toFloat() / newH.toFloat())).coerceIn(-4.0f, 4.0f)
            )
        }
        projects = projects.map { p ->
            if (p.id == current.id) p.copy(
                aspectRatio = nextRatio,
                width = newW,
                height = newH,
                clips = refittedClips,
                updatedAtLabel = "Just now",
                updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
            ) else p
        }
        com.clypra.mobile.app.ClypraEngine().devLog(
            "conform",
            "info",
            "canvas_aspect_changed",
            """{"from":"${current.aspectRatio}","to":"$nextRatio","w":$newW,"h":$newH,"clips":${refittedClips.size}}"""
        )
        showToast("Canvas $nextRatio (${newW}×${newH})")
    }

    fun resetSelectedTransform() {
        val target = selectedClip ?: return
        val defaultScale = if (activeProject?.tracks?.find { it.id == target.trackId }?.type == TrackType.OVERLAY) 0.55f else 1.0f
        updateSelectedTransform(
            offsetX = 0f,
            offsetY = 0f,
            scale = defaultScale,
            rotationDeg = 0f,
            opacity = 1f,
            flipX = false,
            flipY = false,
            blendMode = "Normal",
            fitMode = "Fit",
            label = "Reset Transform"
        )
        showToast("Transform reset")
    }

    fun attachFavoritePrefs(context: android.content.Context) {
        val prefs = context.getSharedPreferences("clypra_ui_prefs", android.content.Context.MODE_PRIVATE)
        favPrefs = prefs
        val savedFilters = prefs.getStringSet("fav_filters", emptySet())?.toSet() ?: emptySet()
        favoriteFilterIds = savedFilters
        val savedBookmarks = prefs.getStringSet("bookmarked_catalog_keys", emptySet())?.toMutableSet() ?: mutableSetOf()
        savedFilters.forEach { savedBookmarks.add(bookmarkKey(CatalogKind.FILTER, it)) }
        bookmarkedCatalogKeys = savedBookmarks
    }

    fun bookmarkKey(kind: CatalogKind, id: String): String = "${kind.name}:$id"

    fun isBookmarked(item: CatalogItem): Boolean =
        bookmarkKey(item.kind, item.id) in bookmarkedCatalogKeys ||
            (item.kind == CatalogKind.FILTER && item.id in favoriteFilterIds)

    fun toggleBookmark(item: CatalogItem) {
        val key = bookmarkKey(item.kind, item.id)
        val next = if (key in bookmarkedCatalogKeys) bookmarkedCatalogKeys - key else bookmarkedCatalogKeys + key
        bookmarkedCatalogKeys = next
        favPrefs?.edit()?.putStringSet("bookmarked_catalog_keys", next)?.apply()
        if (item.kind == CatalogKind.FILTER) {
            val nextFilters = if (key in next) favoriteFilterIds + item.id else favoriteFilterIds - item.id
            favoriteFilterIds = nextFilters
            favPrefs?.edit()?.putStringSet("fav_filters", nextFilters)?.apply()
        }
        showToast(if (key in next) "Bookmarked ${item.title}" else "Removed bookmark")
    }

    fun toggleFavoriteFilter(id: String) {
        val next = if (id in favoriteFilterIds) favoriteFilterIds - id else favoriteFilterIds + id
        favoriteFilterIds = next
        favPrefs?.edit()?.putStringSet("fav_filters", next)?.apply()
        val key = bookmarkKey(CatalogKind.FILTER, id)
        val nextBm = if (id in next) bookmarkedCatalogKeys + key else bookmarkedCatalogKeys - key
        bookmarkedCatalogKeys = nextBm
        favPrefs?.edit()?.putStringSet("bookmarked_catalog_keys", nextBm)?.apply()
    }

    fun updateSelectedAnimation(
        phase: String,
        presetId: String?,
        duration: Float? = null,
        loopSpeed: Float? = null,
        recordHistory: Boolean = true
    ) {
        val target = selectedClip ?: return
        val mapper: (Clip) -> Clip = { c ->
            if (c.id != target.id) c else when (phase) {
                "in" -> c.copy(
                    animInId = presetId,
                    animInDuration = duration?.coerceIn(0.1f, 3.0f) ?: c.animInDuration
                )
                "out" -> c.copy(
                    animOutId = presetId,
                    animOutDuration = duration?.coerceIn(0.1f, 3.0f) ?: c.animOutDuration
                )
                else -> c.copy(
                    animLoopId = presetId,
                    animLoopSpeed = loopSpeed?.coerceIn(0.25f, 3.0f) ?: c.animLoopSpeed
                )
            }
        }
        if (recordHistory) {
            executeCommand("Animate Clip", flashClipId = target.id) { tracks, clips ->
                tracks to clips.map(mapper)
            }
        } else {
            val pid = activeProjectId ?: return
            projects = projects.map { p ->
                if (p.id != pid) p else p.copy(clips = p.clips.map(mapper))
            }
        }
    }

    fun updateSelectedAudioProps(
        volume: Float? = null,
        fadeInSec: Float? = null,
        fadeOutSec: Float? = null,
        pan: Float? = null,
        recordHistory: Boolean = true
    ) {
        val target = selectedClip ?: return
        if (target.kind != ClipKind.AUDIO && target.kind != ClipKind.VIDEO) return
        val mapper: (Clip) -> Clip = { c ->
            if (c.id != target.id) c else c.copy(
                volume = volume?.coerceIn(0f, 2f) ?: c.volume,
                fadeInSec = fadeInSec?.coerceIn(0f, c.durationSec.toFloat()) ?: c.fadeInSec,
                fadeOutSec = fadeOutSec?.coerceIn(0f, c.durationSec.toFloat()) ?: c.fadeOutSec,
                pan = pan?.coerceIn(-1f, 1f) ?: c.pan
            )
        }
        if (recordHistory) {
            executeCommand("Adjust Audio", flashClipId = target.id) { tracks, clips ->
                tracks to clips.map(mapper)
            }
        } else {
            val pid = activeProjectId ?: return
            projects = projects.map { p ->
                if (p.id != pid) p else p.copy(clips = p.clips.map(mapper))
            }
        }
    }

    /**
     * Adds or updates a first-class timeline `filter` clip on a dedicated `FILTER` track
     * (desktop `trackTypeConfig.ts` & `evaluator.ts` parity).
     */
    fun applyFilterClip(
        preset: String,
        intensity: Float,
        revisionId: String? = null,
        contentHash: String? = null,
        recordHistory: Boolean = true
    ) {
        val pid = activeProjectId ?: return
        val proj = activeProject ?: return
        val cleanPreset = preset.trim()
        val clampedInt = intensity.coerceIn(0f, 1f)
        val displayLabel = when {
            cleanPreset.startsWith("builtin:") -> cleanPreset.removePrefix("builtin:").replace("-", " ").replaceFirstChar { it.uppercase() }
            cleanPreset.lowercase(java.util.Locale.US).endsWith(".cube") -> java.io.File(cleanPreset).nameWithoutExtension
            else -> cleanPreset
        }
        val existingFilter = selectedClip?.takeIf { it.kind == ClipKind.FILTER }
            ?: TimelineRules.activeFilterClip(proj.tracks, proj.clips, playheadSec)

        val mutate: (List<Track>, List<Clip>) -> Pair<List<Track>, List<Clip>> = { tracks, clips ->
            when {
                cleanPreset.isEmpty() || cleanPreset == "None" -> {
                    if (existingFilter != null) tracks to clips.filterNot { it.id == existingFilter.id }
                    else tracks to clips
                }
                existingFilter != null -> {
                    tracks to clips.map { c ->
                        if (c.id == existingFilter.id) c.copy(
                            name = displayLabel,
                            filterPreset = cleanPreset,
                            filterIntensity = clampedInt,
                            catalogRevisionId = revisionId ?: c.catalogRevisionId,
                            catalogContentHash = contentHash ?: c.catalogContentHash
                        ) else c
                    }
                }
                else -> {
                    val sel = selectedClip
                    val spanStart: Double
                    val spanDur: Double
                    if (sel != null && (sel.kind == ClipKind.VIDEO || sel.kind == ClipKind.IMAGE)) {
                        spanStart = sel.startTimeSec
                        spanDur = sel.durationSec.coerceAtLeast(0.3)
                    } else {
                        val total = proj.totalDurationSec.coerceAtLeast(0.0)
                        spanStart = playheadSec.coerceIn(0.0, (total - 0.5).coerceAtLeast(0.0))
                        spanDur = if (total > spanStart + 0.3) total - spanStart else 5.0
                    }
                    seq += 1
                    val trackId = "t-f-$seq"
                    val (ensuredTrack, nextTracks) = TimelineRules.resolveInsertTrack(
                        trackType = TrackType.FILTER,
                        startSec = spanStart,
                        durationSec = spanDur,
                        tracks = tracks,
                        clips = clips,
                        makeId = { trackId }
                    )
                    seq += 1
                    val newClip = Clip(
                        id = "c-$seq",
                        trackId = ensuredTrack.id,
                        mediaAssetId = null,
                        kind = ClipKind.FILTER,
                        name = displayLabel,
                        startTimeSec = spanStart,
                        durationSec = spanDur,
                        trimStartSec = 0.0,
                        mediaDurationSec = spanDur,
                        colorSeedHex = 0xFF0F766E,
                        filterPreset = cleanPreset,
                        filterIntensity = clampedInt,
                        catalogRevisionId = revisionId,
                        catalogContentHash = contentHash
                    )
                    // Clear conflicting legacy per-clip filter overrides on overlapped media so the
                    // newly applied F-track filter clip takes immediate effect across preview and export.
                    val spanEnd = spanStart + spanDur
                    val clearedClips = clips.map { c ->
                        if ((c.kind == ClipKind.VIDEO || c.kind == ClipKind.IMAGE) &&
                            c.filterPreset.isNotEmpty() && c.filterPreset != "None" &&
                            c.startTimeSec < spanEnd && (c.startTimeSec + c.durationSec) > spanStart
                        ) {
                            c.copy(filterPreset = "None", filterIntensity = 1.0f)
                        } else c
                    }
                    nextTracks to (clearedClips + newClip)
                }
            }
        }

        if (recordHistory) {
            executeCommand(if (cleanPreset == "None") "Remove Filter" else "Filter $displayLabel") { tracks, clips ->
                mutate(tracks, clips)
            }
        } else {
            projects = projects.map { p ->
                if (p.id != pid) p else {
                    val (nt, nc) = mutate(p.tracks, p.clips)
                    p.copy(
                        tracks = nt,
                        clips = nc,
                        updatedAtLabel = "Just now",
                        updatedAtEpochMs = com.clypra.mobile.prototype.model.ProjectTimestampFormatter.nowEpochMs()
                    )
                }
            }
        }
    }

    fun updateSelectedColorAndEffect(
        filterPreset: String? = null,
        filterIntensity: Float? = null,
        exposure: Float? = null,
        contrast: Float? = null,
        saturation: Float? = null,
        temperature: Float? = null,
        tint: Float? = null,
        brightness: Float? = null,
        vignette: Float? = null,
        grainIntensity: Float? = null,
        effectKind: String? = null,
        recordHistory: Boolean = true
    ) {
        val target = selectedClip ?: activeProject?.clips?.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE } ?: return
        if (recordHistory) {
            executeCommand("Adjust Color/Effects", flashClipId = target.id) { tracks, clips ->
                tracks to clips.map { c ->
                    if (c.id == target.id) c.copy(
                        filterPreset = filterPreset ?: c.filterPreset,
                        filterIntensity = (filterIntensity ?: c.filterIntensity).coerceIn(0f, 1f),
                        exposure = exposure ?: c.exposure,
                        contrast = contrast ?: c.contrast,
                        saturation = saturation ?: c.saturation,
                        temperature = (temperature ?: c.temperature).coerceIn(-1f, 1f),
                        tint = (tint ?: c.tint).coerceIn(-1f, 1f),
                        brightness = (brightness ?: c.brightness).coerceIn(-1f, 1f),
                        vignette = (vignette ?: c.vignette).coerceIn(0f, 1f),
                        grainIntensity = (grainIntensity ?: c.grainIntensity).coerceIn(0f, 1f),
                        effectKind = effectKind ?: c.effectKind
                    ) else c
                }
            }
        } else {
            val pid = activeProjectId ?: return
            projects = projects.map { p ->
                if (p.id != pid) p else p.copy(
                    clips = p.clips.map { c ->
                        if (c.id == target.id) c.copy(
                            filterPreset = filterPreset ?: c.filterPreset,
                            filterIntensity = (filterIntensity ?: c.filterIntensity).coerceIn(0f, 1f),
                            exposure = exposure ?: c.exposure,
                            contrast = contrast ?: c.contrast,
                            saturation = saturation ?: c.saturation,
                            temperature = (temperature ?: c.temperature).coerceIn(-1f, 1f),
                            tint = (tint ?: c.tint).coerceIn(-1f, 1f),
                            brightness = (brightness ?: c.brightness).coerceIn(-1f, 1f),
                            vignette = (vignette ?: c.vignette).coerceIn(0f, 1f),
                            grainIntensity = (grainIntensity ?: c.grainIntensity).coerceIn(0f, 1f),
                            effectKind = effectKind ?: c.effectKind
                        ) else c
                    }
                )
            }
        }
    }

    fun snapTime(candidateSec: Double, ignoreClipId: String, clips: List<Clip>): Double {
        val proj = activeProject ?: return max(0.0, candidateSec)
        val dur = clips.firstOrNull { it.id == ignoreClipId }?.durationSec ?: 0.0
        return TimelineRules.evaluateDragSnap(
            candidateStartSec = candidateSec,
            clipDurationSec = dur,
            ignoreClipId = ignoreClipId,
            clips = clips,
            tracks = proj.tracks,
            playheadSec = playheadSec,
            sequenceEndSec = proj.totalDurationSec,
            pixelsPerSecond = pixelsPerSecond,
            snapEnabled = scenario.magneticSnapEnabled
        ).startTimeSec
    }

    fun loadDebugFixture(kind: String) {
        val p = when (kind) {
            "empty" -> DummyFixtures.emptyProject()
            "short" -> DummyFixtures.shortProject()
            else -> DummyFixtures.longMultitrackProject()
        }
        projects = listOf(p) + projects.filterNot { it.id == p.id }
        openProject(p.id)
        showDebugMenu = false
        showToast("Loaded fixture: ${p.name}")
    }

    fun activeClipsAt(timeSec: Double): List<Clip> {
        val proj = activeProject ?: return emptyList()
        val trackOrder = TimelineRules.layerZIndexMap(proj.tracks)
        val hiddenIds = proj.tracks.filter { it.hidden }.mapTo(HashSet()) { it.id }
        return proj.clips.filter { c ->
            c.trackId !in hiddenIds &&
            timeSec >= c.startTimeSec && (timeSec < c.startTimeSec + c.durationSec ||
                (proj.totalDurationSec > 0 && abs(timeSec - proj.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - proj.totalDurationSec) < 0.05))
        }.sortedBy { trackOrder[it.trackId] ?: 0 }
    }

    fun formatTimecode(sec: Double): String {
        val s = max(0, sec.toInt())
        return String.format(Locale.US, "%02d:%02d", s / 60, s % 60)
    }

    fun formatPreciseTimecode(sec: Double): String {
        val totalMs = max(0L, (sec * 1000.0).toLong())
        val mins = (totalMs / 60000L).toInt()
        val secs = ((totalMs % 60000L) / 1000L).toInt()
        val frames = (((totalMs % 1000L) * 30L) / 1000L).toInt()
        return String.format(Locale.US, "%02d:%02d.%02d", mins, secs, frames)
    }
}
