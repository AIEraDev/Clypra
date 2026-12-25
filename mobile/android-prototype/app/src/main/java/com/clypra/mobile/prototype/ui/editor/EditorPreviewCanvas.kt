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

@Composable
internal fun DummyPreviewCanvas(store: PrototypeStore, project: Project) {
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
