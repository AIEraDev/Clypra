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
import androidx.compose.ui.res.painterResource

@Composable
internal fun MultiTrackTimeline(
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
                                painter = painterResource(if (track.muted) ClypraIcons.VolumeMute else ClypraIcons.Volume),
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
