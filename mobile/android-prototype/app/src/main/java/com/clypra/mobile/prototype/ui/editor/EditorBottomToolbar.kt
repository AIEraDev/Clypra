package com.clypra.mobile.prototype.ui.editor

import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.CallSplit
import androidx.compose.material.icons.automirrored.rounded.LastPage
import androidx.compose.material.icons.outlined.Diamond
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material.icons.rounded.FirstPage
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.ViewColumn
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.TrackType
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.util.Locale

private enum class ToolbarSubMode {
    NONE, OVERLAY, TIMELINE, TRIM, CAPTION_TIMING
}

/**
 * Flagship Option A contextual bottom toolbar with clip-kind specialization
 * and nested L2 sub-bars (`Overlay`, `Timeline`, `Trim`, `Caption Timing`).
 * Exact lockstep parity with iOS `ContextualToolbarView.swift`.
 */
@Composable
internal fun EditorBottomToolbar(
    store: PrototypeStore,
    triggerHaptic: (HapticFeedbackType) -> Unit
) {
    val palette = LocalClypraPalette.current
    val clip = store.selectedClip
    val project = store.activeProject
    var subMode by remember { mutableStateOf(ToolbarSubMode.NONE) }

    // Reset nested L2 mode whenever selection or overlay flag changes.
    LaunchedEffect(clip?.id) {
        if (clip == null) {
            if (subMode == ToolbarSubMode.TRIM || subMode == ToolbarSubMode.CAPTION_TIMING) {
                subMode = ToolbarSubMode.NONE
            }
        } else if (subMode == ToolbarSubMode.OVERLAY || subMode == ToolbarSubMode.TIMELINE) {
            subMode = ToolbarSubMode.NONE
        }
    }

    // Legacy store flag bridge
    LaunchedEffect(store.isOverlayToolbarOpen) {
        if (store.isOverlayToolbarOpen && clip == null) subMode = ToolbarSubMode.OVERLAY
        else if (!store.isOverlayToolbarOpen && subMode == ToolbarSubMode.OVERLAY) subMode = ToolbarSubMode.NONE
    }

    fun selectClipAtPlayhead() {
        val proj = project ?: return
        val t = store.playheadSec
        val trackOrder = proj.tracks.associate { it.id to it.index }
        val hit = proj.clips
            .filter { t >= it.startTimeSec && t < it.startTimeSec + it.durationSec }
            .maxByOrNull { trackOrder[it.trackId] ?: 0 }
            ?: proj.clips.firstOrNull()
        if (hit != null) {
            store.selectedClipId = hit.id
            triggerHaptic(HapticFeedbackType.TextHandleMove)
        }
    }

    val isOverlayClip = clip != null && (
        clip.kind == ClipKind.IMAGE ||
            project?.tracks?.firstOrNull { it.id == clip.trackId }?.type == TrackType.OVERLAY
        )

    val kindDotColor: Color = when {
        subMode == ToolbarSubMode.OVERLAY -> Color(0xFF22C55E)
        subMode == ToolbarSubMode.TIMELINE -> palette.accentPrimary
        clip == null -> palette.accentPrimary
        clip.kind == ClipKind.CAPTION -> Color(0xFFC084FC)
        clip.kind == ClipKind.TEXT -> Color(0xFFFACC15)
        clip.kind == ClipKind.FILTER -> Color(0xFF14B8A6)
        clip.kind == ClipKind.AUDIO -> Color(0xFF34D399)
        isOverlayClip -> Color(0xFF22C55E)
        else -> Color(0xFF38BDF8)
    }

    val contextKey = "${clip?.id ?: "root"}|${clip?.kind?.name ?: ""}|$isOverlayClip|${subMode.name}"

    val joinableNext: Clip? = if (clip != null && project != null) {
        TimelineRules.findJoinableNextClip(clip, project.clips)
    } else null

    val showBack = clip != null || subMode != ToolbarSubMode.NONE
    val backLabel = if (subMode != ToolbarSubMode.NONE) "Back" else "Done"

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(68.dp)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (showBack) {
            Column(
                modifier = Modifier
                    .size(width = 44.dp, height = 52.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(palette.surfaceRaised)
                    .clickable {
                        if (subMode != ToolbarSubMode.NONE) {
                            if (subMode == ToolbarSubMode.OVERLAY) store.isOverlayToolbarOpen = false
                            subMode = ToolbarSubMode.NONE
                        } else {
                            store.selectedClipId = null
                        }
                        triggerHaptic(HapticFeedbackType.TextHandleMove)
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center
            ) {
                Box(Modifier.size(6.dp).clip(CircleShape).background(kindDotColor))
                Spacer(Modifier.height(1.dp))
                Icon(
                    imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowLeft,
                    contentDescription = backLabel,
                    tint = palette.textPrimary,
                    modifier = Modifier.size(19.dp)
                )
                Text(
                    backLabel,
                    color = palette.textMuted,
                    fontSize = 8.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1
                )
            }
            Spacer(Modifier.width(6.dp))
            Box(
                Modifier
                    .width(0.75.dp)
                    .height(34.dp)
                    .background(if (palette.isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault)
            )
            Spacer(Modifier.width(4.dp))
        }

        AnimatedContent(
            targetState = contextKey,
            modifier = Modifier.weight(1f),
            transitionSpec = {
                (fadeIn() + slideInHorizontally { it / 12 }) togetherWith
                    (fadeOut() + slideOutHorizontally { -it / 12 })
            },
            label = "ContextualToolbarOptionA"
        ) { stateKey ->
            val keyParts = stateKey.split('|')
            val targetHasClip = keyParts.getOrNull(0) != "root"
            val targetKindName = keyParts.getOrNull(1).orEmpty()
            val targetIsOverlay = keyParts.getOrNull(2) == "true"
            val targetSubMode = keyParts.getOrNull(3)
                ?.let { runCatching { ToolbarSubMode.valueOf(it) }.getOrNull() }
                ?: ToolbarSubMode.NONE
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                when {
                    // --- L2: Root › Overlay ---
                    targetSubMode == ToolbarSubMode.OVERLAY -> {
                        ClypraToolButton(ClypraIcons.LaunchPlus, "Media PIP", palette.accentPrimary) {
                            store.pendingImportAsOverlay = true
                            store.activeSheet = EditorSheet.MEDIA_PICKER
                        }
                        ClypraToolButton(ClypraIcons.TextTab, "Text", palette.textPrimary) {
                            store.activeSheet = EditorSheet.TEXT
                        }
                        ClypraToolButton(ClypraIcons.StickersTab, "Sticker", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.STICKER
                            store.activeSheet = EditorSheet.CATALOG
                        }
                        ClypraToolButton(ClypraIcons.EffectsTab, "FX Layer", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.VIDEO_EFFECT
                            store.activeSheet = EditorSheet.CATALOG
                        }
                        ClypraToolButton(ClypraIcons.LaunchTemplates, "Template", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.TEXT_TEMPLATE
                            store.activeSheet = EditorSheet.CATALOG
                        }
                    }

                    // --- L2: Root › Timeline Tools ---
                    targetSubMode == ToolbarSubMode.TIMELINE -> {
                        ClypraToolButton(
                            if (store.scenario.magneticSnapEnabled) ClypraIcons.ToolbarSnapOn else ClypraIcons.ToolbarSnapOff,
                            if (store.scenario.magneticSnapEnabled) "Snap ON" else "Snap",
                            if (store.scenario.magneticSnapEnabled) palette.accentPrimary else palette.textMuted
                        ) { store.toggleMagneticSnap(); triggerHaptic(HapticFeedbackType.TextHandleMove) }
                        VectorToolButton(
                            Icons.Rounded.ViewColumn,
                            if (store.rippleEditEnabled) "Ripple ON" else "Ripple",
                            if (store.rippleEditEnabled) palette.accentPrimary else palette.textMuted
                        ) { store.toggleRippleEdit(); triggerHaptic(HapticFeedbackType.TextHandleMove) }
                        VectorToolButton(Icons.AutoMirrored.Rounded.CallSplit, "Split All", palette.textPrimary) {
                            store.splitAllAtPlayhead(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.ToolbarCloseGap, "Close Gaps", palette.textPrimary) {
                            store.closeAllGaps(); triggerHaptic(HapticFeedbackType.TextHandleMove)
                        }
                        ClypraToolButton(ClypraIcons.Recent, "History", palette.textPrimary) {
                            store.activeSheet = EditorSheet.HISTORY
                        }
                    }

                    // --- L2: Clip › Trim ---
                    targetSubMode == ToolbarSubMode.TRIM && targetHasClip && clip != null -> {
                        VectorToolButton(Icons.Rounded.FirstPage, "Trim L", palette.textPrimary) {
                            store.trimStartToPlayhead(); triggerHaptic(HapticFeedbackType.TextHandleMove)
                        }
                        VectorToolButton(Icons.AutoMirrored.Rounded.LastPage, "Trim R", palette.textPrimary) {
                            store.trimEndToPlayhead(); triggerHaptic(HapticFeedbackType.TextHandleMove)
                        }
                        if (joinableNext != null) {
                            VectorToolButton(Icons.Rounded.Link, "Join Next", palette.accentPrimary) {
                                store.joinClipWithNext(joinableNext.id); triggerHaptic(HapticFeedbackType.LongPress)
                            }
                        }
                    }

                    // --- L2: Caption › Sync All Timing ---
                    targetSubMode == ToolbarSubMode.CAPTION_TIMING && targetHasClip && clip != null -> {
                        listOf(-0.5 to "-0.5s", -0.1 to "-0.1s", 0.1 to "+0.1s", 0.5 to "+0.5s").forEach { (delta, lbl) ->
                            Surface(
                                color = palette.surfaceRaised,
                                shape = RoundedCornerShape(11.dp),
                                modifier = Modifier
                                    .padding(horizontal = 2.dp)
                                    .height(44.dp)
                                    .clip(RoundedCornerShape(11.dp))
                                    .clickable {
                                        store.shiftAllCaptions(delta)
                                        triggerHaptic(HapticFeedbackType.TextHandleMove)
                                    }
                            ) {
                                Box(Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                                    Text(lbl, color = palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }

                    // --- L1: Filter Clip Context ---
                    targetHasClip && targetKindName == ClipKind.FILTER.name && clip != null -> {
                        ClypraToolButton(ClypraIcons.FiltersTab, "Edit", palette.accentPrimary) {
                            store.activeCatalogKind = CatalogKind.FILTER
                            store.activeSheet = EditorSheet.FILTERS
                        }
                        ClypraToolButton(ClypraIcons.ToolbarSplit, "Split", palette.textPrimary) {
                            store.splitSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.Cut, "Trim", palette.textPrimary, hasNested = true) {
                            subMode = ToolbarSubMode.TRIM
                        }
                        ClypraToolButton(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                            store.duplicateSelectedClip(false)
                        }
                        ClypraToolButton(ClypraIcons.Trash, "Delete", palette.danger) {
                            store.deleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                    }

                    // --- L1: Caption Cue Context ---
                    targetHasClip && targetKindName == ClipKind.CAPTION.name && clip != null -> {
                        ClypraToolButton(ClypraIcons.Edit, "Edit Cue", palette.accentPrimary) {
                            store.activeSheet = EditorSheet.CAPTIONS
                        }
                        ClypraToolButton(ClypraIcons.CaptionsTab, "Style", palette.textPrimary) {
                            store.activeSheet = EditorSheet.CAPTIONS
                        }
                        ClypraToolButton(ClypraIcons.ToolbarSplit, "Split Cue", palette.textPrimary) {
                            store.splitCaptionCue(clip.id); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        VectorToolButton(Icons.Rounded.Link, "Merge", palette.textPrimary) {
                            store.mergeCaptionWithNext(clip.id); triggerHaptic(HapticFeedbackType.TextHandleMove)
                        }
                        ClypraToolButton(ClypraIcons.Recent, "Timing", palette.textPrimary, hasNested = true) {
                            subMode = ToolbarSubMode.CAPTION_TIMING
                        }
                        ClypraToolButton(ClypraIcons.Fullscreen, "Transform", palette.textPrimary) {
                            store.activeSheet = EditorSheet.TRANSFORM
                        }
                        VectorToolButton(Icons.Outlined.AutoAwesome, "Animate", palette.accentPrimary) {
                            store.activeSheet = EditorSheet.ANIMATION
                        }
                        ClypraToolButton(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                            store.duplicateSelectedClip(false)
                        }
                        ClypraToolButton(ClypraIcons.Trash, "Delete", palette.danger) {
                            store.deleteCaptionCue(clip.id); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                    }

                    // --- L1: Text / Effect / Template Context ---
                    targetHasClip && targetKindName == ClipKind.TEXT.name && clip != null -> {
                        ClypraToolButton(ClypraIcons.Edit, "Edit", palette.accentPrimary) {
                            store.activeSheet = EditorSheet.TEXT
                        }
                        ClypraToolButton(ClypraIcons.TextTab, "Style", palette.textPrimary) {
                            store.activeSheet = EditorSheet.TEXT
                        }
                        ClypraToolButton(ClypraIcons.ToolbarSplit, "Split", palette.textPrimary) {
                            store.splitSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.Cut, "Trim", palette.textPrimary, hasNested = true) {
                            subMode = ToolbarSubMode.TRIM
                        }
                        ClypraToolButton(ClypraIcons.Fullscreen, "Transform", palette.textPrimary) {
                            store.activeSheet = EditorSheet.TRANSFORM
                        }
                        VectorToolButton(Icons.Outlined.AutoAwesome, "Animate", palette.accentPrimary) {
                            store.activeSheet = EditorSheet.ANIMATION
                        }
                        VectorToolButton(Icons.Outlined.Diamond, "Keyframe", palette.accentPrimary) {
                            store.toggleKeyframeAtPlayhead()
                        }
                        ClypraToolButton(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                            store.duplicateSelectedClip(false)
                        }
                        ClypraToolButton(ClypraIcons.Trash, "Delete", palette.danger) {
                            store.deleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.More, "More", palette.textPrimary) {
                            store.showClipActions = true
                        }
                    }

                    // --- L1: Audio / Voiceover Context ---
                    targetHasClip && targetKindName == ClipKind.AUDIO.name && clip != null -> {
                        if (clip.volume > 0f) {
                            ClypraToolButton(ClypraIcons.CaptionsTab, "Captions", palette.accentPrimary) {
                                store.activeSheet = EditorSheet.CAPTIONS
                            }
                        }
                        ClypraToolButton(ClypraIcons.ToolbarSplit, "Split", palette.textPrimary) {
                            store.splitSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.Cut, "Trim", palette.textPrimary, hasNested = true) {
                            subMode = ToolbarSubMode.TRIM
                        }
                        ClypraToolButton(
                            if (clip.volume == 0f) ClypraIcons.VolumeMute else ClypraIcons.Volume,
                            if (clip.volume == 0f) "Unmute" else "Mute",
                            palette.accentPrimary
                        ) { store.toggleSelectedMute() }
                        VectorToolButton(
                            Icons.Outlined.Speed,
                            String.format(Locale.US, "%.1fx", clip.speed),
                            palette.textPrimary
                        ) { store.cycleSelectedSpeed() }
                        ClypraToolButton(ClypraIcons.ToolbarRecordVoiceover, "Voiceover", palette.textPrimary) {
                            store.activeSheet = EditorSheet.AUDIO
                        }
                        VectorToolButton(Icons.Outlined.Diamond, "Vol KF", palette.accentPrimary) {
                            store.toggleKeyframeAtPlayhead()
                        }
                        ClypraToolButton(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                            store.duplicateSelectedClip(false)
                        }
                        ClypraToolButton(ClypraIcons.ToolbarDeleteLeft, "Ripple Del", palette.danger) {
                            store.rippleDeleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.Trash, "Delete", palette.danger) {
                            store.deleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                    }

                    // --- L1: Image / Overlay (PIP) Context ---
                    targetHasClip && targetIsOverlay && clip != null -> {
                        ClypraToolButton(ClypraIcons.ToolbarSplit, "Split", palette.textPrimary) {
                            store.splitSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.Cut, "Trim", palette.textPrimary, hasNested = true) {
                            subMode = ToolbarSubMode.TRIM
                        }
                        ClypraToolButton(ClypraIcons.Fullscreen, "Transform", palette.accentPrimary) {
                            store.activeSheet = EditorSheet.TRANSFORM
                        }
                        ClypraToolButton(ClypraIcons.FiltersTab, "Filters", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.FILTER
                            store.activeSheet = EditorSheet.FILTERS
                        }
                        ClypraToolButton(ClypraIcons.EffectsTab, "Adjust", palette.textPrimary) {
                            store.activeSheet = EditorSheet.FILTERS_EFFECTS
                        }
                        VectorToolButton(Icons.Outlined.AutoAwesome, "Animate", palette.accentPrimary) {
                            store.activeSheet = EditorSheet.ANIMATION
                        }
                        VectorToolButton(Icons.Outlined.Diamond, "Keyframe", palette.accentPrimary) {
                            store.toggleKeyframeAtPlayhead()
                        }
                        ClypraToolButton(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                            store.duplicateSelectedClip(false)
                        }
                        ClypraToolButton(ClypraIcons.Layers, "Stack", palette.textPrimary) {
                            store.duplicateSelectedClip(true)
                        }
                        ClypraToolButton(ClypraIcons.Trash, "Delete", palette.danger) {
                            store.deleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.More, "More", palette.textPrimary) {
                            store.showClipActions = true
                        }
                    }

                    // --- L1: Main Video (V1) Context ---
                    targetHasClip && clip != null -> {
                        if (clip.kind == ClipKind.VIDEO && clip.volume > 0f) {
                            ClypraToolButton(ClypraIcons.CaptionsTab, "Captions", palette.accentPrimary) {
                                store.activeSheet = EditorSheet.CAPTIONS
                            }
                        }
                        ClypraToolButton(ClypraIcons.ToolbarSplit, "Split", palette.textPrimary) {
                            store.splitSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.Cut, "Trim", palette.textPrimary, hasNested = true) {
                            subMode = ToolbarSubMode.TRIM
                        }
                        VectorToolButton(
                            Icons.Outlined.Speed,
                            String.format(Locale.US, "%.1fx", clip.speed),
                            palette.textPrimary
                        ) { store.cycleSelectedSpeed() }
                        ClypraToolButton(
                            if (clip.volume == 0f) ClypraIcons.VolumeMute else ClypraIcons.Volume,
                            if (clip.volume == 0f) "Unmute" else "Mute",
                            palette.textPrimary
                        ) { store.toggleSelectedMute() }
                        ClypraToolButton(ClypraIcons.AudioTab, "Audio", palette.textPrimary) {
                            store.activeSheet = EditorSheet.AUDIO
                        }
                        ClypraToolButton(ClypraIcons.FiltersTab, "Filters", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.FILTER
                            store.activeSheet = EditorSheet.FILTERS
                        }
                        ClypraToolButton(ClypraIcons.EffectsTab, "Adjust", palette.textPrimary) {
                            store.activeSheet = EditorSheet.FILTERS_EFFECTS
                        }
                        ClypraToolButton(ClypraIcons.Fullscreen, "Transform", palette.textPrimary) {
                            store.activeSheet = EditorSheet.TRANSFORM
                        }
                        VectorToolButton(Icons.Outlined.AutoAwesome, "Animate", palette.accentPrimary) {
                            store.activeSheet = EditorSheet.ANIMATION
                        }
                        VectorToolButton(Icons.Outlined.Diamond, "Keyframe", palette.accentPrimary) {
                            store.toggleKeyframeAtPlayhead()
                        }
                        ClypraToolButton(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                            store.duplicateSelectedClip(false)
                        }
                        ClypraToolButton(ClypraIcons.Layers, "Overlay", palette.textPrimary) {
                            store.duplicateSelectedClip(true)
                        }
                        ClypraToolButton(ClypraIcons.ToolbarDeleteLeft, "Ripple Del", palette.danger) {
                            store.rippleDeleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.Trash, "Delete", palette.danger) {
                            store.deleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                        ClypraToolButton(ClypraIcons.More, "More", palette.textPrimary) {
                            store.showClipActions = true
                        }
                    }

                    // --- L0: Root Creation Bar ---
                    else -> {
                        ClypraToolButton(ClypraIcons.Scissors, "Edit", palette.accentPrimary) {
                            selectClipAtPlayhead()
                        }
                        ClypraToolButton(ClypraIcons.AudioTab, "Audio", palette.textPrimary) {
                            store.activeSheet = EditorSheet.AUDIO
                        }
                        ClypraToolButton(ClypraIcons.TextTab, "Text", palette.textPrimary) {
                            store.activeSheet = EditorSheet.TEXT
                        }
                        ClypraToolButton(ClypraIcons.Layers, "Overlay", palette.textPrimary, hasNested = true) {
                            store.isOverlayToolbarOpen = true
                            subMode = ToolbarSubMode.OVERLAY
                        }
                        ClypraToolButton(ClypraIcons.FiltersTab, "Filters", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.FILTER
                            store.activeSheet = EditorSheet.FILTERS
                        }
                        ClypraToolButton(ClypraIcons.EffectsTab, "Effects", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.VIDEO_EFFECT
                            store.activeSheet = EditorSheet.CATALOG
                        }
                        ClypraToolButton(ClypraIcons.TransitionsTab, "Transit.", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.TRANSITION
                            store.activeSheet = EditorSheet.CATALOG
                        }
                        ClypraToolButton(ClypraIcons.StickersTab, "Stickers", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.STICKER
                            store.activeSheet = EditorSheet.CATALOG
                        }
                        ClypraToolButton(ClypraIcons.LaunchTemplates, "Template", palette.textPrimary) {
                            store.activeCatalogKind = CatalogKind.TEXT_TEMPLATE
                            store.activeSheet = EditorSheet.CATALOG
                        }
                        ClypraToolButton(ClypraIcons.More, "Timeline", palette.textPrimary, hasNested = true) {
                            subMode = ToolbarSubMode.TIMELINE
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ClypraToolButton(
    @DrawableRes iconRes: Int,
    label: String,
    tint: Color,
    hasNested: Boolean = false,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Box(
        modifier = Modifier
            .size(width = 56.dp, height = 54.dp)
            .clip(RoundedCornerShape(11.dp))
            .clickable(onClick = onClick)
    ) {
        if (hasNested) {
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = (-6).dp, y = 7.dp)
                    .size(5.dp)
                    .clip(CircleShape)
                    .background(palette.accentPrimary)
            )
        }
        Column(
            modifier = Modifier.align(Alignment.Center).padding(horizontal = 2.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Icon(
                painter = painterResource(iconRes),
                contentDescription = label,
                tint = tint,
                modifier = Modifier.size(19.dp)
            )
            Text(
                text = label,
                color = tint,
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun VectorToolButton(
    icon: ImageVector,
    label: String,
    tint: Color,
    hasNested: Boolean = false,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Box(
        modifier = Modifier
            .size(width = 56.dp, height = 54.dp)
            .clip(RoundedCornerShape(11.dp))
            .clickable(onClick = onClick)
    ) {
        if (hasNested) {
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = (-6).dp, y = 7.dp)
                    .size(5.dp)
                    .clip(CircleShape)
                    .background(palette.accentPrimary)
            )
        }
        Column(
            modifier = Modifier.align(Alignment.Center).padding(horizontal = 2.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = tint,
                modifier = Modifier.size(19.dp)
            )
            Text(
                text = label,
                color = tint,
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}
