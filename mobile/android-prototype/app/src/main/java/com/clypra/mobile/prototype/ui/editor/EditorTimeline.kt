package com.clypra.mobile.prototype.ui.editor

import android.graphics.Bitmap
import android.util.LruCache
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Diamond
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.TrackType
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

private object RustFilmstripCache {
    private val cache = LruCache<String, Bitmap>(160)
    private val engine by lazy { ClypraEngine() }
    private val inFlight = mutableMapOf<String, MutableList<(Bitmap) -> Unit>>()
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-filmstrip").apply { isDaemon = true }
    }

    fun getOrLoad(path: String, timeSec: Double, onLoaded: (Bitmap) -> Unit) {
        val bucket = timeSec.roundToInt()
        val key = "$path#$bucket"
        cache.get(key)?.let {
            onLoaded(it)
            return
        }
        synchronized(inFlight) {
            val existing = inFlight[key]
            if (existing != null) {
                existing.add(onLoaded)
                return
            }
            inFlight[key] = mutableListOf(onLoaded)
        }
        executor.execute {
            val bmp = cache.get(key) ?: run {
                val result = engine.extractThumbnailRgba(path, bucket.toDouble(), 96)
                result?.let { (w, h, rgba) ->
                    Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also {
                        it.copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
                        cache.put(key, it)
                    }
                }
            }
            val callbacks = synchronized(inFlight) { inFlight.remove(key).orEmpty() }
            if (bmp != null) {
                callbacks.forEach { it(bmp) }
            }
        }
    }
}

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
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.06f) else palette.borderDefault

    var trimMagnifierVisible by remember { mutableStateOf(false) }
    var trimMagnifierTime by remember { mutableDoubleStateOf(0.0) }
    var snapGuideSec by remember { mutableStateOf<Double?>(null) }
    val densityPx = LocalDensity.current.density

    LaunchedEffect(store.playheadSec, store.isPlaying, store.pixelsPerSecond) {
        if (store.isPlaying) {
            val targetPx = (store.playheadSec * store.pixelsPerSecond * densityPx).roundToInt().coerceAtLeast(0)
            hScroll.scrollTo(targetPx)
        }
    }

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
        val contentWidthDp = (totalDur * store.pixelsPerSecond).dp + 56.dp

        Column(Modifier.fillMaxSize()) {
            // Flagship Ruler Row with ticks
            Column(Modifier.fillMaxWidth().background(palette.timelineRulerBg)) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(26.dp)
                        .horizontalScroll(hScroll)
                        .padding(start = halfWidthDp, end = halfWidthDp),
                    verticalAlignment = Alignment.Bottom
                ) {
                    val secCount = totalDur.toInt() + 1
                    for (s in 0..secCount) {
                        Column(
                            modifier = Modifier.width(store.pixelsPerSecond.dp).fillMaxHeight(),
                            verticalArrangement = Arrangement.Bottom
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Bottom
                            ) {
                                Text(
                                    if (s % 2 == 0) store.formatTimecode(s.toDouble()) else "",
                                    color = palette.textMuted.copy(alpha = 0.85f),
                                    style = TextStyle(
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 9.sp,
                                        fontFeatureSettings = "tnum"
                                    ),
                                    modifier = Modifier.padding(bottom = 2.dp)
                                )
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.Bottom
                            ) {
                                Box(Modifier.width(1.dp).height(if (s % 2 == 0) 6.dp else 4.dp).background(palette.textMuted.copy(alpha = 0.55f)))
                                Box(Modifier.width(1.dp).height(3.dp).background(palette.textMuted.copy(alpha = 0.25f)))
                                Spacer(Modifier.width(1.dp))
                            }
                        }
                    }
                }
                HorizontalDivider(thickness = 0.5.dp, color = hairline)
            }

            // Tracks Area (2D scrollable + sticky Track Headers)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(vScroll)
            ) {
                // Sticky Track Headers with micro-labels
                Column(
                    modifier = Modifier
                        .width(50.dp)
                        .background(palette.surfaceCard)
                        .padding(top = 8.dp, bottom = 18.dp),
                    verticalArrangement = Arrangement.spacedBy(7.dp)
                ) {
                    project.tracks.sortedBy { it.index }.forEach { track ->
                        val rowH = if (track.type == TrackType.VIDEO) 50.dp else 38.dp
                        val label = when (track.type) {
                            TrackType.VIDEO -> "V${track.index + 1}"
                            TrackType.OVERLAY -> "OV"
                            TrackType.AUDIO -> "A1"
                            TrackType.TEXT -> "TX"
                            TrackType.CAPTION -> "CC"
                        }
                        Column(
                            modifier = Modifier.fillMaxWidth().height(rowH),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Text(
                                label,
                                color = palette.textMuted.copy(alpha = 0.72f),
                                fontSize = 8.5.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 0.5.sp
                            )
                            Spacer(Modifier.height(1.dp))
                            Box(
                                modifier = Modifier
                                    .size(22.dp)
                                    .clip(CircleShape)
                                    .clickable { store.toggleTrackMute(track.id) },
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    painter = painterResource(if (track.muted) ClypraIcons.VolumeMute else ClypraIcons.Volume),
                                    contentDescription = if (track.muted) "Unmute track" else "Mute track",
                                    tint = if (track.muted) palette.danger else palette.textMuted,
                                    modifier = Modifier.size(13.dp)
                                )
                            }
                        }
                    }
                }

                Box(
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(hScroll)
                        .padding(start = halfWidthDp, end = halfWidthDp, top = 8.dp, bottom = 18.dp)
                        .width(contentWidthDp)
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                        project.tracks.sortedBy { it.index }.forEach { track ->
                            val trackClips = project.clips.filter { it.trackId == track.id }
                            val rowH = if (track.type == TrackType.VIDEO) 50.dp else 38.dp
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
                                        isPlaying = store.isPlaying,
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

                                // Iconic trailing '+' Add Clip tile on primary video track
                                if (track.type == TrackType.VIDEO) {
                                    val endSec = trackClips.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0
                                    Box(
                                        modifier = Modifier
                                            .offset(x = (endSec * store.pixelsPerSecond).dp + 8.dp)
                                            .size(34.dp, 36.dp)
                                            .align(Alignment.CenterStart)
                                            .clip(RoundedCornerShape(8.dp))
                                            .background(palette.surfaceRaised)
                                            .border(0.75.dp, Color.White.copy(alpha = 0.14f), RoundedCornerShape(8.dp))
                                            .clickable {
                                                store.pendingImportAsOverlay = false
                                                store.activeSheet = EditorSheet.MEDIA_PICKER
                                            },
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(
                                            painter = painterResource(ClypraIcons.LaunchPlus),
                                            contentDescription = "Add clip",
                                            tint = palette.textPrimary,
                                            modifier = Modifier.size(16.dp)
                                        )
                                    }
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

        // Center-pinned Studio Playhead with crisp top cap handle
        Column(
            modifier = Modifier.align(Alignment.TopCenter),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Box(
                modifier = Modifier
                    .padding(top = 15.dp)
                    .size(width = 10.dp, height = 10.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(palette.timelinePlayhead)
            )
            Box(
                modifier = Modifier
                    .width(2.dp)
                    .fillMaxHeight()
                    .background(palette.timelinePlayhead)
            )
        }

        // Floating Trim Magnifier Loupe
        if (trimMagnifierVisible) {
            Surface(
                color = palette.surfaceFloating,
                shape = RoundedCornerShape(9.dp),
                border = BorderStroke(1.dp, palette.accentPrimary),
                shadowElevation = 8.dp,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 30.dp)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(palette.accentPrimary))
                    Text(
                        "TRIM  ${store.formatPreciseTimecode(trimMagnifierTime)}",
                        color = palette.textPrimary,
                        style = TextStyle(
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Bold,
                            fontFeatureSettings = "tnum"
                        )
                    )
                }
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
    isPlaying: Boolean,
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
    val widthDp = max(30.0, (clip.durationSec - trimDeltaLeftSec + trimDeltaRightSec) * pps).dp
    val leftDp = max(0.0, (clip.startTimeSec + trimDeltaLeftSec) * pps).dp
    val pillShape = RoundedCornerShape(7.dp)

    Box(
        modifier = Modifier
            .offset(x = leftDp)
            .offset { IntOffset(dragOffsetX.roundToInt(), dragOffsetY.roundToInt()) }
            .width(widthDp)
            .fillMaxHeight()
            .clip(pillShape)
            .background(
                Brush.verticalGradient(
                    colors = listOf(lerp(fill, Color.White, 0.08f), lerp(fill, Color.Black, 0.16f))
                )
            )
            .border(if (selected) 2.dp else 0.75.dp, borderColor.copy(alpha = if (selected) 1f else 0.75f), pillShape)
            .clickable(onClick = onTap)
            .pointerInput(clip.id, pps) {
                detectDragGesturesAfterLongPress(
                    onDragEnd = {
                        val deltaSec = (dragOffsetX / density) / pps
                        val rowDelta = ((dragOffsetY / density) / 44f).roundToInt()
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
        // Real Rust-decoded natural-width lazy filmstrip tiles (never stretched/smeared!)
        when (trackType) {
            TrackType.VIDEO, TrackType.OVERLAY -> {
                val tileWDp = 46.dp
                val frameCount = kotlin.math.ceil(widthDp.value / 46f).toInt().coerceAtLeast(1)
                val realPath = clip.mediaAssetId?.takeIf { it.startsWith("/") && clip.kind == ClipKind.VIDEO }
                androidx.compose.foundation.lazy.LazyRow(
                    modifier = Modifier.fillMaxSize(),
                    userScrollEnabled = false
                ) {
                    items(frameCount) { idx ->
                        val sampleSec = clip.trimStartSec + (clip.durationSec * (idx + 0.5) / frameCount)
                        var thumb by remember(realPath, (sampleSec * 2.0).roundToInt()) { mutableStateOf<Bitmap?>(null) }
                        if (realPath != null && !isPlaying) {
                            LaunchedEffect(realPath, sampleSec.roundToInt(), isPlaying) {
                                RustFilmstripCache.getOrLoad(realPath, sampleSec) { bmp ->
                                    thumb = bmp
                                }
                            }
                        }
                        Box(Modifier.width(tileWDp).fillMaxHeight()) {
                            thumb?.let { bmp ->
                                Image(
                                    bitmap = bmp.asImageBitmap(),
                                    contentDescription = null,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                            }
                            if (idx > 0) {
                                Box(Modifier.width(0.75.dp).fillMaxHeight().background(Color.Black.copy(alpha = 0.28f)))
                            }
                        }
                    }
                }
            }
            TrackType.AUDIO -> {
                val barCount = ((widthDp.value / 6f).toInt()).coerceIn(4, 36)
                Row(
                    modifier = Modifier.fillMaxSize().padding(horizontal = 4.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val heights = listOf(0.32f, 0.72f, 0.54f, 0.92f, 0.44f, 0.8f, 0.6f, 0.36f)
                    repeat(barCount) { idx ->
                        val frac = heights[abs(clip.id.hashCode() + idx * 3) % heights.size]
                        Box(
                            Modifier
                                .width(2.dp)
                                .fillMaxHeight(frac)
                                .clip(CircleShape)
                                .background(Color.White.copy(alpha = 0.36f))
                        )
                    }
                }
            }
            else -> Unit
        }

        // Top accent rim
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                .fillMaxWidth()
                .height(2.dp)
                .background(borderColor.copy(alpha = 0.7f))
        )

        // Inline clip label
        Text(
            clip.name,
            color = Color.White.copy(alpha = 0.94f),
            fontSize = 9.5.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .align(Alignment.CenterStart)
                .padding(horizontal = if (selected) 16.dp else 6.dp)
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
                    .size(11.dp)
            )
        }

        // Ergonomic rounded pill trim handles with grip lines when selected
        if (selected) {
            TrimHandlePill(
                alignment = Alignment.CenterStart,
                modifier = Modifier
                    .align(Alignment.CenterStart)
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
            TrimHandlePill(
                alignment = Alignment.CenterEnd,
                modifier = Modifier
                    .align(Alignment.CenterEnd)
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
private fun TrimHandlePill(alignment: Alignment, modifier: Modifier = Modifier) {
    val shape = if (alignment == Alignment.CenterStart) {
        RoundedCornerShape(topStart = 7.dp, bottomStart = 7.dp)
    } else {
        RoundedCornerShape(topEnd = 7.dp, bottomEnd = 7.dp)
    }
    Box(
        modifier = modifier
            .width(12.dp)
            .fillMaxHeight()
            .background(Color.White, shape),
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier
                .width(2.dp)
                .height(14.dp)
                .clip(CircleShape)
                .background(Color(0xFF0B0E12).copy(alpha = 0.5f))
        )
    }
}
