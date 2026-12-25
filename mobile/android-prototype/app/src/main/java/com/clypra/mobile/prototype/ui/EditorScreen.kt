package com.clypra.mobile.prototype.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ArrowBackIosNew
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ClosedCaption
import androidx.compose.material.icons.outlined.ContentCut
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Diamond
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.FileCopy
import androidx.compose.material.icons.outlined.FilterVintage
import androidx.compose.material.icons.outlined.Fullscreen
import androidx.compose.material.icons.outlined.FullscreenExit
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Redo
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material.icons.outlined.Title
import androidx.compose.material.icons.outlined.Undo
import androidx.compose.material.icons.outlined.VolumeOff
import androidx.compose.material.icons.outlined.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.TrackType
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.ExportStage
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.ClypraSpacing
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import kotlin.math.max
import kotlin.math.roundToInt

@Composable
fun EditorScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val project = store.activeProject ?: return
    val haptics = LocalHapticFeedback.current
    var showExitConfirm by remember { mutableStateOf(false) }

    BackHandler(enabled = true) {
        when {
            store.activeSheet != EditorSheet.NONE -> store.activeSheet = EditorSheet.NONE
            store.exportStage != ExportStage.IDLE -> if (store.exportStage != ExportStage.RUNNING) store.exportStage = ExportStage.IDLE
            store.isFullscreen -> store.isFullscreen = false
            store.isOverlayToolbarOpen -> store.isOverlayToolbarOpen = false
            store.selectedClipId != null -> store.selectedClipId = null
            else -> showExitConfirm = true
        }
    }

    fun triggerHaptic(type: HapticFeedbackType = HapticFeedbackType.TextHandleMove) {
        if (store.scenario.hapticsEnabled) haptics.performHapticFeedback(type)
    }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
        val isWide = maxWidth >= 600.dp
        val isTablet = maxWidth >= 840.dp

        Column(Modifier.fillMaxSize()) {
            // 1. Top Bar
            EditorTopBar(store, project)

            // 2. Preview Canvas (splits side-by-side with Inspector summary on Tablet/Foldable)
            if (!store.isFullscreen && isTablet) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(0.50f)
                        .background(palette.bgPreview)
                ) {
                    Box(
                        modifier = Modifier.weight(0.66f).fillMaxHeight(),
                        contentAlignment = Alignment.Center
                    ) {
                        DummyPreviewCanvas(store, project)
                    }
                    Column(
                        modifier = Modifier
                            .weight(0.34f)
                            .fillMaxHeight()
                            .background(palette.surfaceCard)
                            .padding(ClypraSpacing.lg),
                        verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)
                    ) {
                        val sel = store.selectedClip
                        Text(
                            if (sel != null) sel.name else project.name,
                            color = palette.textPrimary,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            if (sel != null) "Kind: ${sel.kind} · Speed: ${sel.speed}x · Opacity: ${(sel.opacity * 100).toInt()}%"
                            else "${project.aspectRatio} · ${project.tracks.size} tracks · ${project.clips.size} clips",
                            color = palette.textMuted,
                            fontSize = 12.sp
                        )
                        if (sel?.catalogRevisionId != null) {
                            Text(
                                "Pinned: ${sel.catalogRevisionId} (${sel.catalogContentHash ?: "local"})",
                                color = palette.accentPrimary,
                                fontSize = 11.sp
                            )
                        }
                        Spacer(Modifier.height(ClypraSpacing.sm))
                        Text("Shortcuts: Space Play · S Split · Del Remove · Ctrl+Z Undo", color = palette.textMuted, fontSize = 11.sp)
                    }
                }
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(if (store.isFullscreen) 1f else if (isWide) 0.48f else 0.42f)
                        .background(palette.bgPreview),
                    contentAlignment = Alignment.Center
                ) {
                    DummyPreviewCanvas(store, project)
                }
            }

            if (!store.isFullscreen) {
                // 3. Transport Row
                TransportBar(store, project, ::triggerHaptic)

                // 4. Multi-Track Timeline
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(if (isWide) 0.36f else 0.36f)
                        .background(palette.timelineBg)
                ) {
                    MultiTrackTimeline(store, project, ::triggerHaptic)
                }

                // 5. Contextual Bottom Toolbar
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(1.dp)
                        .background(palette.borderDefault)
                )
                EditorBottomToolbar(store, ::triggerHaptic)
            }
        }

        // Non-blocking / modal Editor sheets
        when (store.activeSheet) {
            EditorSheet.MEDIA_PICKER -> MediaPickerModalSheet(store)
            EditorSheet.TEXT -> TextTemplatesSheet(store)
            EditorSheet.CAPTIONS -> CaptionsSheet(store)
            EditorSheet.AUDIO -> AudioVoiceOverSheet(store)
            EditorSheet.FILTERS_EFFECTS -> FiltersEffectsSheet(store)
            EditorSheet.TRANSFORM -> TransformBlendSheet(store)
            EditorSheet.CATALOG -> CatalogBrowserModalSheet(store)
            EditorSheet.HISTORY -> HistoryModalSheet(store)
            EditorSheet.EXPORT_SETTINGS -> ExportSettingsModalSheet(store)
            EditorSheet.SEND_TO_DESKTOP -> SendToDesktopModalSheet(store)
            EditorSheet.NONE -> {}
        }

        if (store.exportStage != ExportStage.IDLE) {
            ExportProgressAndResultOverlay(store)
        }

        if (showExitConfirm) {
            androidx.compose.material3.AlertDialog(
                onDismissRequest = { showExitConfirm = false },
                title = { Text("Leave editor?") },
                text = { Text("Your project is autosaved. Return to Projects?") },
                confirmButton = {
                    Button(
                        onClick = {
                            showExitConfirm = false
                            store.closeEditor()
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accentPrimary,
                            contentColor = palette.accentOnPrimary
                        )
                    ) { Text("Go Home") }
                },
                dismissButton = {
                    androidx.compose.material3.TextButton(onClick = { showExitConfirm = false }) {
                        Text("Stay")
                    }
                }
            )
        }
    }
}

@Composable
private fun EditorTopBar(store: PrototypeStore, project: Project) {
    val palette = LocalClypraPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(
            onClick = { store.closeEditor() },
            modifier = Modifier.size(44.dp)
        ) {
            Icon(Icons.Outlined.Close, contentDescription = "Close project", tint = palette.textPrimary, modifier = Modifier.size(21.dp))
        }
        Surface(
            color = palette.surfaceRaised,
            shape = RoundedCornerShape(ClypraRadius.pill)
        ) {
            Text(
                "${project.aspectRatio} · Saved",
                color = palette.textMuted,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
            )
        }
        Spacer(Modifier.weight(1f))
        IconButton(
            onClick = { store.activeSheet = EditorSheet.SEND_TO_DESKTOP },
            modifier = Modifier.size(40.dp)
        ) {
            Icon(Icons.Outlined.Devices, contentDescription = "Send to Desktop", tint = palette.textPrimary, modifier = Modifier.size(19.dp))
        }
        IconButton(
            onClick = {
                store.pendingImportAsOverlay = false
                store.activeSheet = EditorSheet.MEDIA_PICKER
            },
            modifier = Modifier
                .size(32.dp)
                .clip(RoundedCornerShape(7.dp))
                .background(palette.surfaceRaised)
                .border(0.75.dp, palette.borderDefault.copy(alpha = 0.7f), RoundedCornerShape(7.dp))
        ) {
            Icon(Icons.Outlined.Add, contentDescription = "Import media", tint = palette.textPrimary, modifier = Modifier.size(18.dp))
        }
        Spacer(Modifier.width(8.dp))
        Button(
            enabled = project.clips.isNotEmpty(),
            onClick = { store.activeSheet = EditorSheet.EXPORT_SETTINGS },
            shape = RoundedCornerShape(8.dp),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 0.dp),
            modifier = Modifier.height(32.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = palette.accentPrimary,
                contentColor = palette.accentOnPrimary
            )
        ) {
            Text("Export", fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
        }
    }
}

@Composable
private fun DummyPreviewCanvas(store: PrototypeStore, project: Project) {
    val palette = LocalClypraPalette.current
    val aspectFloat = when (project.aspectRatio) {
        "16:9" -> 16f / 9f
        "1:1" -> 1f
        "21:9" -> 21f / 9f
        else -> 9f / 16f
    }
    val active = store.activeClipsAt(store.playheadSec)
    val baseVisual = active.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
    val overlays = active.filter { (it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE) && it.id != baseVisual?.id }
    val texts = active.filter { it.kind == ClipKind.TEXT }
    val captions = active.filter { it.kind == ClipKind.CAPTION }

    Box(
        modifier = Modifier
            .fillMaxHeight(0.94f)
            .aspectRatio(aspectFloat)
            .background(Color(0xFF10151C))
            .border(1.dp, palette.borderDefault)
            .clickable {
                if (project.clips.isNotEmpty()) {
                    if (!store.isPlaying && store.playheadSec >= project.totalDurationSec - 0.05) {
                        store.playheadSec = 0.0
                    }
                    store.isPlaying = !store.isPlaying
                }
            },
        contentAlignment = Alignment.Center
    ) {
        if (project.clips.isEmpty()) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(ClypraSpacing.md)) {
                Text("Empty Timeline", color = Color.White, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(ClypraSpacing.xs))
                Text("Tap + to add videos or photos", color = palette.textMuted, fontSize = 12.sp)
            }
        } else if (baseVisual != null) {
            val tint = when (baseVisual.filterPreset) {
                "Cinematic" -> Color(0x331E3A5F)
                "Warm" -> Color(0x33B45309)
                "Cool" -> Color(0x330EA5E9)
                "B&W" -> Color(0x881F2937)
                else -> Color.Transparent
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(baseVisual.colorSeedHex))
                    .background(tint),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        if (baseVisual.isMissing) "MISSING MEDIA" else baseVisual.name,
                        color = if (baseVisual.isMissing) palette.danger else Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 8.dp)
                    )
                    Text(
                        "${baseVisual.aspectLabel} · ${baseVisual.speed}x" +
                            (if (baseVisual.filterPreset != "None") " · ${baseVisual.filterPreset}" else "") +
                            (if (baseVisual.effectKind != "None") " · ${baseVisual.effectKind}" else ""),
                        color = Color.White.copy(alpha = 0.78f),
                        fontSize = 11.sp
                    )
                }
            }
        }

        // Stacked PIP Overlays (Direct-Manipulation: drag, pinch-zoom, rotate, snap-to-center)
        overlays.forEach { ov ->
            val isOvSelected = store.selectedClipId == ov.id
            var liveX by remember(ov.id, ov.offsetX) { mutableFloatStateOf(ov.offsetX) }
            var liveY by remember(ov.id, ov.offsetY) { mutableFloatStateOf(ov.offsetY) }
            var liveScale by remember(ov.id, ov.scale) { mutableFloatStateOf(ov.scale) }
            var liveRot by remember(ov.id, ov.rotationDeg) { mutableFloatStateOf(ov.rotationDeg) }

            val snappedX = if (kotlin.math.abs(liveX) < 0.03f) 0f else liveX
            val snappedY = if (kotlin.math.abs(liveY) < 0.03f) 0f else liveY

            if (isOvSelected && (snappedX == 0f || snappedY == 0f)) {
                if (snappedX == 0f) {
                    Box(
                        modifier = Modifier
                            .width(1.dp)
                            .fillMaxHeight()
                            .background(palette.accentPrimary.copy(alpha = 0.7f))
                    )
                }
                if (snappedY == 0f) {
                    Box(
                        modifier = Modifier
                            .height(1.dp)
                            .fillMaxWidth()
                            .background(palette.accentPrimary.copy(alpha = 0.7f))
                    )
                }
            }

            Box(
                modifier = Modifier
                    .graphicsLayer {
                        translationX = snappedX * 180f
                        translationY = snappedY * 260f
                        rotationZ = liveRot
                        alpha = ov.opacity
                        scaleX = if (ov.flipX) -1f else 1f
                        scaleY = if (ov.flipY) -1f else 1f
                    }
                    .fillMaxWidth(liveScale.coerceIn(0.25f, 1.0f))
                    .fillMaxHeight(liveScale.coerceIn(0.2f, 0.85f))
                    .background(Color(ov.colorSeedHex))
                    .border(
                        width = if (isOvSelected) 2.dp else 1.dp,
                        color = if (isOvSelected) palette.accentPrimary else palette.trackOverlayBorder
                    )
                    .clickable { store.selectedClipId = ov.id }
                    .pointerInput(ov.id) {
                        detectTransformGestures { _, pan, zoom, rotation ->
                            store.selectedClipId = ov.id
                            liveX = (liveX + pan.x / 180f).coerceIn(-0.6f, 0.6f)
                            liveY = (liveY + pan.y / 260f).coerceIn(-0.6f, 0.6f)
                            liveScale = (liveScale * zoom).coerceIn(0.25f, 2.0f)
                            liveRot += rotation
                            store.updateSelectedTransform(
                                offsetX = if (kotlin.math.abs(liveX) < 0.03f) 0f else liveX,
                                offsetY = if (kotlin.math.abs(liveY) < 0.03f) 0f else liveY,
                                scale = liveScale,
                                rotationDeg = liveRot,
                                label = "Transform Overlay"
                            )
                        }
                    },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    "PIP: ${ov.name}",
                    color = Color.White,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(4.dp)
                )
                if (isOvSelected) {
                    Box(Modifier.size(8.dp).align(Alignment.TopStart).background(palette.accentPrimary))
                    Box(Modifier.size(8.dp).align(Alignment.TopEnd).background(palette.accentPrimary))
                    Box(Modifier.size(8.dp).align(Alignment.BottomStart).background(palette.accentPrimary))
                    Box(Modifier.size(8.dp).align(Alignment.BottomEnd).background(palette.accentPrimary))
                }
            }
        }

        // Text Overlays
        texts.forEach { t ->
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 18.dp)
                    .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(ClypraRadius.xs))
                    .padding(horizontal = 10.dp, vertical = 4.dp)
            ) {
                Text(t.textContent, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
            }
        }

        // Captions
        captions.firstOrNull()?.let { cap ->
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 14.dp, start = 8.dp, end = 8.dp)
                    .background(Color.Black.copy(alpha = 0.72f), RoundedCornerShape(ClypraRadius.xs))
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(cap.textContent, color = Color(0xFFFACC15), fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
            }
        }

        if (store.isFullscreen) {
            IconButton(
                onClick = { store.isFullscreen = false },
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(ClypraSpacing.sm)
                    .size(ClypraSpacing.touchMin)
                    .background(Color.Black.copy(alpha = 0.5f), RoundedCornerShape(ClypraRadius.sm))
            ) {
                Icon(Icons.Outlined.FullscreenExit, contentDescription = "Exit fullscreen", tint = Color.White)
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TransportBar(store: PrototypeStore, project: Project, triggerHaptic: (HapticFeedbackType) -> Unit) {
    val palette = LocalClypraPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(44.dp)
            .padding(horizontal = ClypraSpacing.sm),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(
            onClick = { store.isFullscreen = !store.isFullscreen },
            modifier = Modifier.size(ClypraSpacing.touchMin)
        ) {
            Icon(Icons.Outlined.Fullscreen, contentDescription = "Fullscreen preview", tint = palette.textPrimary)
        }
        Spacer(Modifier.weight(1f))
        IconButton(
            enabled = project.clips.isNotEmpty(),
            onClick = {
                if (!store.isPlaying && store.playheadSec >= project.totalDurationSec - 0.05) {
                    store.playheadSec = 0.0
                }
                store.isPlaying = !store.isPlaying
                triggerHaptic(HapticFeedbackType.TextHandleMove)
            },
            modifier = Modifier.size(ClypraSpacing.touchMin)
        ) {
            Icon(
                if (store.isPlaying) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
                contentDescription = if (store.isPlaying) "Pause preview" else "Play preview",
                tint = if (project.clips.isEmpty()) palette.textMuted else palette.textPrimary
            )
        }
        Spacer(Modifier.weight(1f))
        Box(
            modifier = Modifier
                .size(ClypraSpacing.touchMin)
                .combinedClickable(
                    enabled = store.canUndo || store.history.isNotEmpty(),
                    onClick = { if (store.canUndo) { store.undo(); triggerHaptic(HapticFeedbackType.TextHandleMove) } },
                    onLongClick = { store.activeSheet = EditorSheet.HISTORY }
                ),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Outlined.Undo, contentDescription = "Undo (long-press for history)", tint = if (store.canUndo) palette.textPrimary else palette.textMuted)
        }
        Box(
            modifier = Modifier
                .size(ClypraSpacing.touchMin)
                .combinedClickable(
                    enabled = store.canRedo || store.history.isNotEmpty(),
                    onClick = { if (store.canRedo) { store.redo(); triggerHaptic(HapticFeedbackType.TextHandleMove) } },
                    onLongClick = { store.activeSheet = EditorSheet.HISTORY }
                ),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Outlined.Redo, contentDescription = "Redo (long-press for history)", tint = if (store.canRedo) palette.textPrimary else palette.textMuted)
        }
    }
}

@Composable
private fun MultiTrackTimeline(
    store: PrototypeStore,
    project: Project,
    triggerHaptic: (HapticFeedbackType) -> Unit
) {
    val palette = LocalClypraPalette.current
    val hScroll = rememberScrollState()
    val vScroll = rememberScrollState()
    val density = LocalDensity.current

    var trimMagnifierVisible by remember { mutableStateOf(false) }
    var trimMagnifierTime by remember { mutableDoubleStateOf(0.0) }
    var snapGuideSec by remember { mutableStateOf<Double?>(null) }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                detectTransformGestures { _, _, zoom, _ ->
                    if (zoom != 1f) {
                        store.pixelsPerSecond = (store.pixelsPerSecond * zoom).coerceIn(24f, 260f)
                    }
                }
            }
    ) {
        val halfWidthDp = maxWidth / 2
        val totalDur = max(4.0, project.totalDurationSec + 2.0)
        val contentWidthDp = (totalDur * store.pixelsPerSecond).dp

        Column(Modifier.fillMaxSize()) {
            // Sticky Ruler Row
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(26.dp)
                    .background(palette.timelineRulerBg)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .horizontalScroll(hScroll)
                        .padding(start = halfWidthDp, end = halfWidthDp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val secCount = totalDur.toInt() + 1
                    for (s in 0..secCount) {
                        Box(
                            modifier = Modifier.width(store.pixelsPerSecond.dp),
                            contentAlignment = Alignment.CenterStart
                        ) {
                            Text(
                                if (s % 2 == 0) store.formatTimecode(s.toDouble()) else "•",
                                color = palette.textMuted,
                                fontSize = 10.sp
                            )
                        }
                    }
                }
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterStart)
                        .background(palette.timelineRulerBg)
                        .padding(horizontal = ClypraSpacing.sm, vertical = 4.dp)
                ) {
                    Text(
                        "${store.formatTimecode(store.playheadSec)} / ${store.formatTimecode(project.totalDurationSec)}",
                        color = palette.textPrimary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            // Tracks Area (2D scrollable + sticky Track Headers)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(vScroll)
            ) {
                Column(
                    modifier = Modifier
                        .width(48.dp)
                        .background(palette.surfaceCard)
                        .padding(top = ClypraSpacing.sm, bottom = ClypraSpacing.lg),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    project.tracks.sortedBy { it.index }.forEach { track ->
                        val rowH = if (track.type == TrackType.VIDEO) 48.dp else 36.dp
                        Row(
                            modifier = Modifier.fillMaxWidth().height(rowH),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                if (track.muted) Icons.Outlined.VolumeOff else Icons.Outlined.VolumeUp,
                                contentDescription = if (track.muted) "Unmute track" else "Mute track",
                                tint = if (track.muted) palette.danger else palette.textMuted,
                                modifier = Modifier
                                    .size(22.dp)
                                    .clickable { store.toggleTrackMute(track.id) }
                                    .padding(2.dp)
                            )
                        }
                    }
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(hScroll)
                        .padding(start = halfWidthDp, end = halfWidthDp, top = ClypraSpacing.sm, bottom = ClypraSpacing.lg)
                        .width(contentWidthDp)
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        project.tracks.sortedBy { it.index }.forEach { track ->
                            val trackClips = project.clips.filter { it.trackId == track.id }
                            val rowH = if (track.type == TrackType.VIDEO) 48.dp else 36.dp
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(rowH)
                            ) {
                                trackClips.forEach { clip ->
                                    TimelineClipPill(
                                        clip = clip,
                                        trackType = track.type,
                                        trackIndex = track.index,
                                        selected = store.selectedClipId == clip.id,
                                        pps = store.pixelsPerSecond,
                                        onTap = {
                                            store.selectedClipId = if (store.selectedClipId == clip.id) null else clip.id
                                            store.isOverlayToolbarOpen = false
                                            triggerHaptic(HapticFeedbackType.TextHandleMove)
                                        },
                                        onMoveCommit = { newStart, newTrackIdx ->
                                            snapGuideSec = null
                                            store.moveClip(clip.id, newStart, newTrackIdx)
                                            triggerHaptic(HapticFeedbackType.LongPress)
                                        },
                                        onSnapPreview = { sec -> snapGuideSec = sec },
                                        onTrimLive = { t ->
                                            trimMagnifierVisible = true
                                            trimMagnifierTime = t
                                        },
                                        onTrimCommit = { ns, nd, nt ->
                                            trimMagnifierVisible = false
                                            store.trimClip(clip.id, ns, nd, nt)
                                            triggerHaptic(HapticFeedbackType.TextHandleMove)
                                        }
                                    )
                                }
                            }
                        }
                    }

                    // Green Magnetic Snap Guide
                    snapGuideSec?.let { sec ->
                        Box(
                            modifier = Modifier
                                .offset(x = (sec * store.pixelsPerSecond).dp)
                                .width(2.dp)
                                .height(220.dp)
                                .background(palette.timelineSnapGuide)
                        )
                    }
                }
            }
        }

        // Center-pinned Playhead
        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 22.dp)
                .width(2.dp)
                .fillMaxHeight()
                .background(palette.timelinePlayhead)
        )

        // Floating Trim Magnifier Loupe (above finger)
        if (trimMagnifierVisible) {
            Surface(
                color = palette.surfaceFloating,
                shape = RoundedCornerShape(ClypraRadius.sm),
                border = BorderStroke(1.dp, palette.accentPrimary),
                shadowElevation = 8.dp,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 28.dp)
            ) {
                Text(
                    "TRIM  ${store.formatPreciseTimecode(trimMagnifierTime)}",
                    color = palette.textPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                )
            }
        }

        // Keep playhead synced with horizontal scroll position
        val scrollSec = with(density) { (hScroll.value / density.density) / store.pixelsPerSecond }.toDouble()
        if (!store.isPlaying && hScroll.isScrollInProgress) {
            store.playheadSec = scrollSec.coerceIn(0.0, max(0.0, project.totalDurationSec))
        }
    }
}

@Composable
private fun TimelineClipPill(
    clip: Clip,
    trackType: TrackType,
    trackIndex: Int,
    selected: Boolean,
    pps: Float,
    onTap: () -> Unit,
    onMoveCommit: (Double, Int) -> Unit,
    onSnapPreview: (Double?) -> Unit,
    onTrimLive: (Double) -> Unit,
    onTrimCommit: (Double, Double, Double) -> Unit
) {
    val palette = LocalClypraPalette.current
    val fill = when (trackType) {
        TrackType.VIDEO -> palette.trackVideoFill
        TrackType.OVERLAY -> palette.trackOverlayFill
        TrackType.AUDIO -> palette.trackAudioFill
        TrackType.TEXT -> palette.trackTextFill
        TrackType.CAPTION -> palette.trackCaptionFill
    }
    val borderColor = if (selected) Color.White else when {
        clip.isMissing -> palette.danger
        trackType == TrackType.VIDEO -> palette.trackVideoBorder
        trackType == TrackType.OVERLAY -> palette.trackOverlayBorder
        trackType == TrackType.AUDIO -> palette.trackAudioBorder
        trackType == TrackType.TEXT -> palette.trackTextBorder
        else -> palette.trackCaptionBorder
    }

    var dragOffsetX by remember { mutableFloatStateOf(0f) }
    var dragOffsetY by remember { mutableFloatStateOf(0f) }
    var trimDeltaLeftSec by remember { mutableDoubleStateOf(0.0) }
    var trimDeltaRightSec by remember { mutableDoubleStateOf(0.0) }
    val widthDp = max(28.0, (clip.durationSec - trimDeltaLeftSec + trimDeltaRightSec) * pps).dp
    val leftDp = max(0.0, (clip.startTimeSec + trimDeltaLeftSec) * pps).dp

    Box(
        modifier = Modifier
            .offset(x = leftDp)
            .offset { IntOffset(dragOffsetX.roundToInt(), dragOffsetY.roundToInt()) }
            .width(widthDp)
            .fillMaxHeight()
            .background(fill, RoundedCornerShape(ClypraRadius.clip))
            .border(if (selected) 2.dp else 0.75.dp, borderColor, RoundedCornerShape(ClypraRadius.clip))
            .clickable(onClick = onTap)
            .pointerInput(clip.id, pps) {
                detectDragGesturesAfterLongPress(
                    onDragEnd = {
                        val deltaSec = (dragOffsetX / density) / pps
                        val rowDelta = ((dragOffsetY / density) / 42f).roundToInt()
                        val newStart = max(0.0, clip.startTimeSec + deltaSec)
                        val newTrack = max(0, trackIndex + rowDelta)
                        dragOffsetX = 0f
                        dragOffsetY = 0f
                        onMoveCommit(newStart, newTrack)
                    },
                    onDragCancel = {
                        dragOffsetX = 0f
                        dragOffsetY = 0f
                        onSnapPreview(null)
                    },
                    onDrag = { change, dragAmount ->
                        change.consume()
                        dragOffsetX += dragAmount.x
                        dragOffsetY += dragAmount.y
                        onSnapPreview(max(0.0, clip.startTimeSec + (dragOffsetX / density) / pps))
                    }
                )
            }
    ) {
        // Subtle top inner accent strip + inline clip label for pro timeline readability
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                .fillMaxWidth()
                .height(2.dp)
                .background(borderColor.copy(alpha = 0.65f))
        )
        Text(
            clip.name,
            color = Color.White.copy(alpha = 0.9f),
            fontSize = 9.5.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .align(Alignment.CenterStart)
                .padding(horizontal = if (selected) 15.dp else 6.dp)
        )

        // Keyframe diamonds
        clip.keyframes.forEach { kf ->
            Icon(
                Icons.Outlined.Diamond,
                contentDescription = "Keyframe",
                tint = palette.accentSoft,
                modifier = Modifier
                    .offset(x = (kf.timeOffsetSec * pps).dp)
                    .align(Alignment.CenterStart)
                    .size(12.dp)
            )
        }

        // Left & Right white trim handles when selected
        if (selected) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .width(12.dp)
                    .fillMaxHeight()
                    .background(Color.White)
                    .pointerInput(clip.id, pps) {
                        detectDragGestures(
                            onDragEnd = {
                                val applied = trimDeltaLeftSec.coerceIn(-clip.trimStartSec, clip.durationSec - 0.3)
                                val newStart = max(0.0, clip.startTimeSec + applied)
                                val newDur = max(0.3, clip.durationSec - applied)
                                val newTrim = max(0.0, clip.trimStartSec + applied)
                                trimDeltaLeftSec = 0.0
                                onTrimCommit(newStart, newDur, newTrim)
                            },
                            onDragCancel = {
                                trimDeltaLeftSec = 0.0
                                onTrimCommit(clip.startTimeSec, clip.durationSec, clip.trimStartSec)
                            },
                            onDrag = { change, dragAmount ->
                                change.consume()
                                trimDeltaLeftSec = (trimDeltaLeftSec + (dragAmount.x / density) / pps)
                                    .coerceIn(-clip.trimStartSec, clip.durationSec - 0.3)
                                onTrimLive(max(0.0, clip.startTimeSec + trimDeltaLeftSec))
                            }
                        )
                    }
            )
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .width(12.dp)
                    .fillMaxHeight()
                    .background(Color.White)
                    .pointerInput(clip.id, pps) {
                        detectDragGestures(
                            onDragEnd = {
                                val finalDur = max(0.3, clip.durationSec + trimDeltaRightSec)
                                trimDeltaRightSec = 0.0
                                onTrimCommit(clip.startTimeSec, finalDur, clip.trimStartSec)
                            },
                            onDragCancel = {
                                trimDeltaRightSec = 0.0
                                onTrimCommit(clip.startTimeSec, clip.durationSec, clip.trimStartSec)
                            },
                            onDrag = { change, dragAmount ->
                                change.consume()
                                trimDeltaRightSec += (dragAmount.x / density) / pps
                                onTrimLive(max(0.3, clip.startTimeSec + clip.durationSec + trimDeltaRightSec))
                            }
                        )
                    }
            )
        }
    }
}

@Composable
private fun EditorBottomToolbar(store: PrototypeStore, triggerHaptic: (HapticFeedbackType) -> Unit) {
    val palette = LocalClypraPalette.current
    val mode = when {
        store.selectedClip != null -> "CLIP"
        store.isOverlayToolbarOpen -> "OVERLAY"
        else -> "DEFAULT"
    }

    AnimatedContent(
        targetState = mode,
        transitionSpec = { fadeIn() togetherWith fadeOut() },
        label = "ContextualToolbar"
    ) { currentMode ->
        when (currentMode) {
            "OVERLAY" -> {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .padding(horizontal = ClypraSpacing.sm),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Surface(
                        color = palette.surfaceRaised,
                        shape = RoundedCornerShape(ClypraRadius.sm),
                        border = BorderStroke(1.dp, palette.borderDefault),
                        modifier = Modifier
                            .size(width = 40.dp, height = 48.dp)
                            .clip(RoundedCornerShape(ClypraRadius.sm))
                            .clickable { store.isOverlayToolbarOpen = false }
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(Icons.Outlined.ArrowBackIosNew, contentDescription = "Back", tint = palette.textPrimary, modifier = Modifier.size(16.dp))
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    ToolButton(Icons.Outlined.Add, "Add overlay", palette.textPrimary) {
                        store.pendingImportAsOverlay = true
                        store.activeSheet = EditorSheet.MEDIA_PICKER
                    }
                    Spacer(Modifier.weight(1f))
                }
            }
            "CLIP" -> {
                val clip = store.selectedClip
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = ClypraSpacing.xs),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    ToolButton(Icons.Outlined.ArrowBackIosNew, "Back", palette.textPrimary) { store.selectedClipId = null }
                    ToolButton(Icons.Outlined.ContentCut, "Split", palette.textPrimary) {
                        store.splitSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                    }
                    ToolButton(Icons.Outlined.Speed, "${clip?.speed ?: 1f}x", palette.textPrimary) { store.cycleSelectedSpeed() }
                    ToolButton(
                        if ((clip?.volume ?: 1f) == 0f) Icons.Outlined.VolumeOff else Icons.Outlined.VolumeUp,
                        if ((clip?.volume ?: 1f) == 0f) "Unmute" else "Mute",
                        palette.textPrimary
                    ) { store.toggleSelectedMute() }
                    ToolButton(Icons.Outlined.Diamond, "Keyframe", palette.accentPrimary) { store.toggleKeyframeAtPlayhead() }
                    ToolButton(Icons.Outlined.AutoAwesome, "Transform", palette.textPrimary) { store.activeSheet = EditorSheet.TRANSFORM }
                    ToolButton(Icons.Outlined.FileCopy, "Duplicate", palette.textPrimary) { store.duplicateSelectedClip(false) }
                    ToolButton(Icons.Outlined.Layers, "Stack", palette.textPrimary) { store.duplicateSelectedClip(true) }
                    ToolButton(Icons.Outlined.Delete, "Delete", palette.danger) {
                        store.deleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                    }
                }
            }
            else -> {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = ClypraSpacing.xs),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    ToolButton(Icons.Outlined.ContentCut, "Edit", palette.textPrimary) {
                        store.activeProject?.clips?.firstOrNull()?.let { store.selectedClipId = it.id }
                    }
                    ToolButton(Icons.Outlined.MusicNote, "Audio", palette.textPrimary) { store.activeSheet = EditorSheet.AUDIO }
                    ToolButton(Icons.Outlined.Title, "Text", palette.textPrimary) { store.activeSheet = EditorSheet.TEXT }
                    ToolButton(Icons.Outlined.ClosedCaption, "Captions", palette.textPrimary) { store.activeSheet = EditorSheet.CAPTIONS }
                    ToolButton(Icons.Outlined.Layers, "Overlay", palette.textPrimary) { store.isOverlayToolbarOpen = true }
                    ToolButton(Icons.Outlined.FilterVintage, "Filters", palette.textPrimary) {
                        store.activeCatalogKind = com.clypra.mobile.prototype.model.CatalogKind.FILTER
                        store.activeSheet = EditorSheet.CATALOG
                    }
                    ToolButton(Icons.Outlined.AutoAwesome, "Effects", palette.textPrimary) {
                        store.activeCatalogKind = com.clypra.mobile.prototype.model.CatalogKind.VIDEO_EFFECT
                        store.activeSheet = EditorSheet.CATALOG
                    }
                    ToolButton(Icons.Outlined.ContentCut, "Transitions", palette.textPrimary) {
                        store.activeCatalogKind = com.clypra.mobile.prototype.model.CatalogKind.TRANSITION
                        store.activeSheet = EditorSheet.CATALOG
                    }
                    ToolButton(Icons.Outlined.EmojiEmotions, "Stickers", palette.textPrimary) {
                        store.activeCatalogKind = com.clypra.mobile.prototype.model.CatalogKind.STICKER
                        store.activeSheet = EditorSheet.CATALOG
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolButton(icon: ImageVector, label: String, tint: Color, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .size(width = 60.dp, height = 54.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(20.dp))
        Spacer(Modifier.height(3.dp))
        Text(label, color = tint, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, letterSpacing = 0.1.sp)
    }
}
