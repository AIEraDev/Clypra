package com.clypra.mobile.prototype.ui.editor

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


import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.editor.sheets.AudioVoiceOverSheet
import com.clypra.mobile.prototype.ui.editor.sheets.CaptionsSheet
import com.clypra.mobile.prototype.ui.editor.sheets.CatalogBrowserModalSheet
import com.clypra.mobile.prototype.ui.editor.sheets.ExportProgressAndResultOverlay
import com.clypra.mobile.prototype.ui.editor.sheets.ExportSettingsModalSheet
import com.clypra.mobile.prototype.ui.editor.sheets.FiltersEffectsSheet
import com.clypra.mobile.prototype.ui.editor.sheets.FiltersStripModalSheet
import com.clypra.mobile.prototype.ui.editor.sheets.HistoryModalSheet
import com.clypra.mobile.prototype.ui.editor.sheets.MediaPickerModalSheet
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import com.clypra.mobile.prototype.engine.StudioTextEffectRenderer
import com.clypra.mobile.prototype.ui.editor.sheets.SendToDesktopModalSheet
import com.clypra.mobile.prototype.ui.editor.sheets.TextTemplatesSheet
import com.clypra.mobile.prototype.ui.editor.sheets.TransformBlendSheet

@Composable
fun EditorScreen(store: PrototypeStore, fallbackProject: Project? = null) {
    val palette = LocalClypraPalette.current
    val project = store.activeProject ?: fallbackProject ?: return
    val haptics = LocalHapticFeedback.current
    var showExitConfirm by remember { mutableStateOf(false) }
    val editorCtx = LocalContext.current
    val hostView = LocalView.current
    DisposableEffect(hostView) {
        val prevKeepScreenOn = hostView.keepScreenOn
        hostView.keepScreenOn = true
        onDispose { hostView.keepScreenOn = prevKeepScreenOn }
    }
    LaunchedEffect(Unit) { StudioTextEffectRenderer.prewarm(editorCtx) }
    LaunchedEffect(store.activeSheet) {
        if (store.activeSheet == EditorSheet.NONE) {
            store.flushPendingHistoryGesture()
        }
    }

    fun triggerHaptic(type: HapticFeedbackType = HapticFeedbackType.TextHandleMove) {
        if (store.scenario.hapticsEnabled) haptics.performHapticFeedback(type)
    }

    BackHandler(enabled = !store.isExportPresented && store.exportStage == ExportStage.IDLE) {
        when {
            showExitConfirm -> showExitConfirm = false
            store.activeSheet != EditorSheet.NONE -> {
                triggerHaptic()
                store.activeSheet = EditorSheet.NONE
            }
            store.isFullscreen -> {
                triggerHaptic()
                store.isFullscreen = false
            }
            store.isOverlayToolbarOpen -> {
                triggerHaptic()
                store.isOverlayToolbarOpen = false
            }
            store.selectedClipId != null -> {
                triggerHaptic()
                store.selectedClipId = null
            }
            else -> {
                store.isPlaying = false
                showExitConfirm = true
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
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

            // Persistent caption generation status pill (visible even after closing CaptionsStudioSheet)
            if (store.isGeneratingCaptions) {
                var elapsedSec by remember(store.captionGenerationStartedMs) { mutableStateOf(0) }
                LaunchedEffect(store.isGeneratingCaptions, store.captionGenerationStartedMs) {
                    while (store.isGeneratingCaptions) {
                        elapsedSec = ((System.currentTimeMillis() - store.captionGenerationStartedMs) / 1000L).toInt().coerceAtLeast(0)
                        kotlinx.coroutines.delay(1000L)
                    }
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                        .clip(androidx.compose.foundation.shape.RoundedCornerShape(10.dp))
                        .background(palette.accentPrimary.copy(alpha = 0.16f))
                        .border(0.8.dp, palette.accentPrimary.copy(alpha = 0.45f), androidx.compose.foundation.shape.RoundedCornerShape(10.dp))
                        .padding(horizontal = 10.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    androidx.compose.material3.CircularProgressIndicator(
                        color = palette.accentPrimary,
                        strokeWidth = 2.dp,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        "Generating captions · ${store.captionGenerationClipName ?: "clip"} · ${elapsedSec}s",
                        color = palette.textPrimary,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        "Cancel",
                        color = palette.danger,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier
                            .clip(androidx.compose.foundation.shape.RoundedCornerShape(6.dp))
                            .clickable { store.cancelCaptionGeneration() }
                            .padding(horizontal = 6.dp, vertical = 2.dp)
                    )
                }
            }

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
            EditorSheet.FILTERS -> FiltersStripModalSheet(store)
            EditorSheet.FILTERS_EFFECTS -> FiltersEffectsSheet(store)
            EditorSheet.TRANSFORM -> TransformBlendSheet(store)
            EditorSheet.ANIMATION -> com.clypra.mobile.prototype.ui.editor.sheets.AnimationModalSheet(store)
            EditorSheet.CATALOG -> CatalogBrowserModalSheet(store)
            EditorSheet.HISTORY -> HistoryModalSheet(store)
            EditorSheet.EXPORT_SETTINGS -> {
                store.activeSheet = EditorSheet.NONE
                store.exportStage = ExportStage.IDLE
                store.isExportPresented = true
            }
            EditorSheet.SEND_TO_DESKTOP -> SendToDesktopModalSheet(store)
            EditorSheet.NONE -> {}
        }

        if (showExitConfirm) {
            androidx.compose.material3.AlertDialog(
                onDismissRequest = { showExitConfirm = false },
                title = { Text("Leave editor?") },
                text = { Text("Your project is autosaved. Return to home?") },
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
                    ) { Text("Close") }
                },
                dismissButton = {
                    androidx.compose.material3.TextButton(onClick = { showExitConfirm = false }) {
                        Text("Stay")
                    }
                }
            )
        }
    }

    if (store.isExportPresented || store.exportStage != ExportStage.IDLE) {
        ExportFlowScreen(store)
    }
    }
}
