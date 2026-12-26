package com.clypra.mobile.prototype.ui.editor

import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.CallSplit
import androidx.compose.material.icons.outlined.Diamond
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material.icons.rounded.CloseFullscreen
import androidx.compose.material.icons.rounded.ContentCut
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.FilterCenterFocus
import androidx.compose.material.icons.rounded.FirstPage
import androidx.compose.material.icons.automirrored.rounded.LastPage
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.ViewColumn
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons

@Composable
internal fun EditorBottomToolbar(
    store: PrototypeStore,
    triggerHaptic: (HapticFeedbackType) -> Unit
) {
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
                        .padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Surface(
                        color = palette.surfaceRaised,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .size(width = 40.dp, height = 44.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable { store.isOverlayToolbarOpen = false }
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowLeft,
                                contentDescription = "Back",
                                tint = palette.textPrimary,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    ClypraToolButton(ClypraIcons.LaunchPlus, "Add overlay", palette.textPrimary) {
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
                        .padding(horizontal = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    Surface(
                        color = palette.surfaceRaised,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .padding(end = 4.dp)
                            .size(width = 36.dp, height = 44.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable { store.selectedClipId = null }
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowLeft,
                                contentDescription = "Back",
                                tint = palette.textPrimary,
                                modifier = Modifier.size(19.dp)
                            )
                        }
                    }
                    ClypraToolButton(ClypraIcons.ToolbarSplit, "Split", palette.textPrimary) {
                        store.splitSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                    }
                    VectorToolButton(Icons.Rounded.FirstPage, "Trim L", palette.textPrimary) {
                        store.trimStartToPlayhead(); triggerHaptic(HapticFeedbackType.TextHandleMove)
                    }
                    VectorToolButton(Icons.AutoMirrored.Rounded.LastPage, "Trim R", palette.textPrimary) {
                        store.trimEndToPlayhead(); triggerHaptic(HapticFeedbackType.TextHandleMove)
                    }
                    VectorToolButton(Icons.Outlined.Speed, "${clip?.speed ?: 1f}x", palette.textPrimary) {
                        store.cycleSelectedSpeed()
                    }
                    ClypraToolButton(
                        if ((clip?.volume ?: 1f) == 0f) ClypraIcons.VolumeMute else ClypraIcons.Volume,
                        if ((clip?.volume ?: 1f) == 0f) "Unmute" else "Mute",
                        palette.textPrimary
                    ) { store.toggleSelectedMute() }
                    VectorToolButton(Icons.Outlined.Diamond, "Keyframe", palette.accentPrimary) {
                        store.toggleKeyframeAtPlayhead()
                    }
                    ClypraToolButton(ClypraIcons.Edit, "Transform", palette.textPrimary) {
                        store.activeSheet = EditorSheet.TRANSFORM
                    }
                    ClypraToolButton(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                        store.duplicateSelectedClip(false)
                    }
                    ClypraToolButton(ClypraIcons.Layers, "Stack", palette.textPrimary) {
                        store.duplicateSelectedClip(true)
                    }
                    val joinClip = clip?.takeIf { c ->
                        store.activeProject?.let { TimelineRules.findJoinableNextClip(c, it.clips) != null } == true
                    }
                    if (joinClip != null) {
                        VectorToolButton(Icons.Rounded.Link, "Join", palette.accentPrimary) {
                            store.joinClipWithNext(joinClip.id); triggerHaptic(HapticFeedbackType.LongPress)
                        }
                    }
                    VectorToolButton(Icons.Rounded.DeleteSweep, "Ripple Del", palette.danger) {
                        store.rippleDeleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                    }
                    ClypraToolButton(ClypraIcons.Trash, "Delete", palette.danger) {
                        store.deleteSelectedClip(); triggerHaptic(HapticFeedbackType.LongPress)
                    }
                    VectorToolButton(Icons.Rounded.MoreHoriz, "More", palette.textPrimary) {
                        store.showClipActions = true
                    }
                }
            }
            else -> {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    ClypraToolButton(ClypraIcons.Scissors, "Edit", palette.textPrimary) {
                        store.activeProject?.clips?.firstOrNull()?.let { store.selectedClipId = it.id }
                    }
                    ClypraToolButton(ClypraIcons.AudioTab, "Audio", palette.textPrimary) {
                        store.activeSheet = EditorSheet.AUDIO
                    }
                    ClypraToolButton(ClypraIcons.TextTab, "Text", palette.textPrimary) {
                        store.activeSheet = EditorSheet.TEXT
                    }
                    ClypraToolButton(ClypraIcons.CaptionsTab, "Captions", palette.textPrimary) {
                        store.activeSheet = EditorSheet.CAPTIONS
                    }
                    ClypraToolButton(ClypraIcons.Layers, "Overlay", palette.textPrimary) {
                        store.isOverlayToolbarOpen = true
                    }
                    ClypraToolButton(ClypraIcons.FiltersTab, "Filters", palette.textPrimary) {
                        store.activeCatalogKind = CatalogKind.FILTER
                        store.activeSheet = EditorSheet.FILTERS
                    }
                    ClypraToolButton(ClypraIcons.EffectsTab, "Effects", palette.textPrimary) {
                        store.activeCatalogKind = CatalogKind.VIDEO_EFFECT
                        store.activeSheet = EditorSheet.CATALOG
                    }
                    ClypraToolButton(ClypraIcons.TransitionsTab, "Transitions", palette.textPrimary) {
                        store.activeCatalogKind = CatalogKind.TRANSITION
                        store.activeSheet = EditorSheet.CATALOG
                    }
                    ClypraToolButton(ClypraIcons.StickersTab, "Stickers", palette.textPrimary) {
                        store.activeCatalogKind = CatalogKind.STICKER
                        store.activeSheet = EditorSheet.CATALOG
                    }
                    ClypraToolButton(ClypraIcons.LaunchTemplates, "Templates", palette.textPrimary) {
                        store.activeCatalogKind = CatalogKind.TEXT_TEMPLATE
                        store.activeSheet = EditorSheet.CATALOG
                    }
                    VectorToolButton(
                        Icons.Rounded.FilterCenterFocus,
                        "Snap",
                        if (store.scenario.magneticSnapEnabled) palette.accentPrimary else palette.textMuted
                    ) { store.toggleMagneticSnap() }
                    VectorToolButton(
                        Icons.Rounded.ViewColumn,
                        "Ripple",
                        if (store.rippleEditEnabled) palette.accentPrimary else palette.textMuted
                    ) { store.toggleRippleEdit() }
                    VectorToolButton(Icons.AutoMirrored.Rounded.CallSplit, "Split All", palette.textPrimary) {
                        store.splitAllAtPlayhead(); triggerHaptic(HapticFeedbackType.LongPress)
                    }
                    VectorToolButton(Icons.Rounded.CloseFullscreen, "Close Gaps", palette.textPrimary) {
                        store.closeAllGaps(); triggerHaptic(HapticFeedbackType.TextHandleMove)
                    }
                }
            }
        }
    }
}

@Composable
private fun ClypraToolButton(@DrawableRes iconRes: Int, label: String, tint: Color, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .size(width = 60.dp, height = 52.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(painter = painterResource(iconRes), contentDescription = label, tint = tint, modifier = Modifier.size(19.dp))
        Spacer(Modifier.height(4.dp))
        Text(label, color = tint, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
private fun VectorToolButton(icon: ImageVector, label: String, tint: Color, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .size(width = 60.dp, height = 52.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(19.dp))
        Spacer(Modifier.height(4.dp))
        Text(label, color = tint, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}
