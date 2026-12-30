package com.clypra.mobile.prototype.ui.editor

import android.graphics.Bitmap
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.zIndex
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.outlined.Diamond
import androidx.compose.material.icons.outlined.Map
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCut
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.FirstPage
import androidx.compose.material.icons.rounded.HorizontalRule
import androidx.compose.material.icons.automirrored.rounded.LastPage
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.LockOpen
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material.icons.automirrored.rounded.CallSplit
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import com.clypra.mobile.prototype.model.Track
import com.clypra.mobile.prototype.theme.ClypraRadius
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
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
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.TrackType
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.nio.ByteBuffer
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

private class LanePointerRef(@Volatile var x: Float = 0f)

private val timelineDevLog by lazy { ClypraEngine() }

internal object RustFilmstripCache {
    private val cache = LruCache<String, Bitmap>(360)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val engine by lazy { ClypraEngine() }
    private val inFlight = mutableMapOf<String, MutableList<(Bitmap?) -> Unit>>()
    private val pendingCount = java.util.concurrent.atomic.AtomicInteger(0)
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-filmstrip").apply {
            isDaemon = true
            priority = Thread.MIN_PRIORITY + 1
        }
    }

    fun getCached(path: String, bucketMs: Int): Bitmap? = cache.get("$path#$bucketMs")

    fun getOrLoad(path: String, bucketMs: Int, isPlaying: Boolean = false, onLoaded: (Bitmap?) -> Unit) {
        val key = "$path#$bucketMs"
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
            // Keep playback responsive: bound queued tiles while actively playing.
            if (isPlaying && pendingCount.get() >= 6) {
                onLoaded(null)
                return
            }
            inFlight[key] = mutableListOf(onLoaded)
        }
        pendingCount.incrementAndGet()
        executor.execute {
            try {
                // Cooperative yield during playback so the video decoder keeps priority.
                if (isPlaying) {
                    runCatching { Thread.sleep(28L) }
                }
                val bmp = cache.get(key) ?: run {
                    // Prefer the ready 540p proxy (16x fewer pixels than 4K) for ultra-fast streaming!
                    val decodePath = com.clypra.mobile.prototype.engine.ProxyManager.resolvePlaybackPath(path, proxyEnabled = true)
                    val result = engine.extractThumbnailRgba(decodePath, bucketMs / 1000.0, 96)
                    result?.let { (w, h, rgba) ->
                        Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also {
                            it.copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
                            cache.put(key, it)
                        }
                    }
                }
                val callbacks = synchronized(inFlight) { inFlight.remove(key).orEmpty() }
                mainHandler.post {
                    callbacks.forEach { it(bmp) }
                }
            } finally {
                pendingCount.decrementAndGet()
            }
        }
    }
}

/**
 * Option A · Unified Studio Canvas Timeline (pixel-exact parity with iOS `TimelineAreaView.swift`).
 * - Single shared coordinate space: `headerW + halfW + (-playheadSec * pps)`
 * - Zero-allocation Compose `Canvas` adaptive ruler ported from desktop `rulerScale.ts`
 * - Frame-cell ruler highlight at high zoom
 * - Shared `TrackVisualSpec` heights & official `ClypraIcons.*` headers
 * - Live magnetic snapping with haptic tick, wide 30dp trim hit targets, transition cut pills & micro-badges
 */
@Composable
internal fun MultiTrackTimeline(
    store: PrototypeStore,
    project: Project,
    triggerHaptic: (HapticFeedbackType) -> Unit
) {
    val palette = LocalClypraPalette.current
    val vScroll = rememberScrollState()
    val density = LocalDensity.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.06f) else palette.borderDefault
    val sortedTracks = remember(project.tracks) { TimelineRules.displayOrder(project.tracks) }
    val rowHeightsDp = remember(sortedTracks, project.clips) {
        sortedTracks.map { t ->
            TimelineMath.trackSpec(t, project.tracks, project.clips.filter { it.trackId == t.id }).rowHeight.value
        }
    }

    var trimMagnifierVisible by remember { mutableStateOf(false) }
    var trimMagnifierTime by remember { mutableDoubleStateOf(0.0) }
    var snapGuideSec by remember { mutableStateOf<Double?>(null) }
    var snapAnchorSec by remember { mutableStateOf<Double?>(null) }
    var lastSnapSec by remember { mutableStateOf<Double?>(null) }
    var isClipDragging by remember { mutableStateOf(false) }
    var isTrimmingAny by remember { mutableStateOf(false) }
    val lanePointerRef = remember { LanePointerRef() }
    var autoScrollVelPx by remember { mutableFloatStateOf(0f) }
    var flingVelSecPerSec by remember { mutableDoubleStateOf(0.0) }
    var actionTrack by remember { mutableStateOf<Track?>(null) }
    val latestPps by rememberUpdatedState(store.pixelsPerSecond)
    val latestTotalDur by rememberUpdatedState(project.totalDurationSec)
    val latestDensity by rememberUpdatedState(density.density)
    val latestIsClipDragging by rememberUpdatedState(isClipDragging)
    val latestIsTrimmingAny by rememberUpdatedState(isTrimmingAny)
    val latestAutoScrollVel by rememberUpdatedState(autoScrollVelPx)
    val latestPlayheadSec by rememberUpdatedState(store.playheadSec)
    val latestIsPlaying by rememberUpdatedState(store.isPlaying)

    // Smooth 60fps exponential decay fling scroll for effortless long-video navigation.
    LaunchedEffect(flingVelSecPerSec != 0.0) {
        if (flingVelSecPerSec == 0.0) return@LaunchedEffect
        var lastNanos = 0L
        while (abs(flingVelSecPerSec) > 0.08) {
            if (latestIsClipDragging || latestIsTrimmingAny || latestIsPlaying) {
                flingVelSecPerSec = 0.0
                break
            }
            withFrameNanos { now ->
                if (lastNanos != 0L) {
                    val dt = ((now - lastNanos) / 1_000_000_000.0).coerceIn(0.001, 0.05)
                    val maxDur = max(0.0, latestTotalDur)
                    val next = latestPlayheadSec + flingVelSecPerSec * dt
                    if (next <= 0.0 || next >= maxDur) {
                        store.playheadSec = next.coerceIn(0.0, maxDur)
                        flingVelSecPerSec = 0.0
                    } else {
                        store.playheadSec = next
                        flingVelSecPerSec *= exp(-5.2 * dt)
                    }
                }
                lastNanos = now
            }
        }
        flingVelSecPerSec = 0.0
    }

    // Smooth 60fps quadratic edge auto-scroll shared by BOTH trim handles and whole-clip drag.
    LaunchedEffect(isClipDragging, isTrimmingAny) {
        if (!isClipDragging && !isTrimmingAny) {
            autoScrollVelPx = 0f
            return@LaunchedEffect
        }
        var lastNanos = 0L
        while (true) {
            withFrameNanos { now ->
                if (lastNanos != 0L) {
                    val dt = ((now - lastNanos) / 1_000_000_000.0).coerceIn(0.0, 0.05)
                    val velDp = latestAutoScrollVel / max(1f, latestDensity)
                    if (abs(velDp) > 0.5f) {
                        val deltaSec = (velDp * dt) / max(1.0, latestPps.toDouble())
                        val maxSec = max(latestTotalDur + 10.0, latestPlayheadSec + 6.0)
                        store.playheadSec = (latestPlayheadSec + deltaSec).coerceIn(0.0, maxSec)
                    }
                }
                lastNanos = now
            }
        }
    }

    val labelPaint = remember(palette.textMuted) {
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = palette.textMuted.copy(alpha = 0.86f).toArgb()
            textSize = with(density) { 9.sp.toPx() }
            typeface = Typeface.MONOSPACE
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val headerW = TimelineMetrics.HeaderWidth
        val laneW = (maxWidth - headerW - 0.5.dp).coerceAtLeast(1.dp)
        val halfW = laneW / 2
        val showMinimap = project.totalDurationSec >= 6.0
        val minimapH = if (showMinimap) TimelineMetrics.MinimapHeight else 0.dp
        val tracksViewportH = (maxHeight - minimapH - TimelineMetrics.RulerHeight - (if (showMinimap) 1.0.dp else 0.5.dp)).coerceAtLeast(0.dp)
        val pps = store.pixelsPerSecond
        val rulerScale = remember(pps, project.fps) { TimelineMath.rulerScale(pps, project.fps) }
        val pxPerFrameDp = pps / max(1, project.fps).toFloat()
        val halfSec = (halfW.value / max(1f, pps)).toDouble()
        val viewportStartSec = max(0.0, store.playheadSec - halfSec - 2.0)
        val viewportEndSec = store.playheadSec + halfSec + (if (store.isPlaying) 6.0 else 2.5)
        val renderPadSec = (48f / max(1f, pps)).toDouble()
        val cullMinSec = store.playheadSec - halfSec - renderPadSec
        val cullMaxSec = store.playheadSec + halfSec + renderPadSec

        val laneGestureModifier = Modifier
            // Read-only Initial-pass observer on the immobile lane viewport: gives exact
            // finger X in [0..laneW] with ZERO layout feedback loop during trim/move/auto-scroll.
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    lanePointerRef.x = down.position.x
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val ch = event.changes.firstOrNull { it.id == down.id } ?: break
                        lanePointerRef.x = ch.position.x
                        if (!ch.pressed) break
                    }
                }
            }
            .pointerInput(Unit) {
                val touchSlop = viewConfiguration.touchSlop
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    flingVelSecPerSec = 0.0
                    var totalDx = 0f
                    var totalDy = 0f
                    var lockedMode = 0 // 0 = undecided, 1 = scrub, 2 = zoom, 3 = vertical pass-through
                    var emaVelSec = 0.0
                    var lastMoveMs = 0L
                    while (true) {
                        val event = awaitPointerEvent()
                        val pressed = event.changes.filter { it.pressed }
                        if (pressed.isEmpty()) {
                            if (lockedMode == 1 && !latestIsClipDragging && !latestIsTrimmingAny && abs(emaVelSec) > 0.35) {
                                flingVelSecPerSec = emaVelSec.coerceIn(-180.0, 180.0)
                            }
                            break
                        }

                        if (pressed.size >= 2) {
                            lockedMode = 2
                            flingVelSecPerSec = 0.0
                            val zoom = event.calculateZoom()
                            if (abs(zoom - 1f) > 0.005f) {
                                val dynamicMin = min(24f, TimelineMath.fitPps(latestTotalDur, laneW.value))
                                store.pixelsPerSecond = (latestPps * zoom)
                                    .coerceIn(dynamicMin, TimelineMetrics.MAX_PPS)
                            }
                            event.changes.forEach { it.consume() }
                        } else {
                            val change = pressed.first()
                            if (latestIsClipDragging || latestIsTrimmingAny || change.isConsumed) break
                            val dx = change.position.x - change.previousPosition.x
                            val dy = change.position.y - change.previousPosition.y
                            if (lockedMode == 0) {
                                totalDx += dx
                                totalDy += dy
                                if (abs(totalDx) > touchSlop && abs(totalDx) > abs(totalDy) * 1.1f) {
                                    lockedMode = 1
                                    store.isPlaying = false
                                    lastMoveMs = change.uptimeMillis
                                } else if (abs(totalDy) > touchSlop && abs(totalDy) > abs(totalDx) * 1.1f) {
                                    lockedMode = 3
                                }
                            }
                            if (lockedMode == 1) {
                                val deltaSec = ((dx / latestDensity) / max(1f, latestPps)).toDouble()
                                val next = (store.playheadSec - deltaSec)
                                    .coerceIn(0.0, max(0.0, latestTotalDur))
                                store.playheadSec = next
                                val dtSec = ((change.uptimeMillis - lastMoveMs) / 1000.0).coerceIn(0.004, 0.1)
                                lastMoveMs = change.uptimeMillis
                                val instVel = -deltaSec / dtSec
                                emaVelSec = emaVelSec * 0.6 + instVel * 0.4
                                change.consume()
                            }
                        }
                    }
                }
            }

        // Full-height fixed left header rail backdrop + crisp 0.5dp vertical seam
        Row(Modifier.fillMaxSize()) {
            Box(
                Modifier
                    .width(headerW)
                    .fillMaxHeight()
                    .background(palette.surfaceCard)
            )
            Box(
                Modifier
                    .width(0.5.dp)
                    .fillMaxHeight()
                    .background(hairline)
            )
            Spacer(Modifier.weight(1f))
        }

        Column(Modifier.fillMaxSize()) {
            // Long-video Overview Minimap / Navigator Bar (tap or drag anywhere to jump instantly)
            if (showMinimap) {
                TimelineOverviewMinimap(
                    project = project,
                    playheadSec = store.playheadSec,
                    laneW = laneW,
                    pps = pps,
                    headerW = headerW,
                    hairline = hairline,
                    onJump = { targetSec ->
                        flingVelSecPerSec = 0.0
                        store.isPlaying = false
                        store.playheadSec = targetSec.coerceIn(0.0, max(0.0, project.totalDurationSec))
                    }
                )
                HorizontalDivider(thickness = 0.5.dp, color = hairline)
            }

            // Fixed top row: corner cap + Adaptive Canvas Ruler
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(TimelineMetrics.RulerHeight)
            ) {
                Box(
                    Modifier
                        .width(headerW)
                        .fillMaxHeight()
                        .background(palette.timelineRulerBg)
                )
                Box(
                    Modifier
                        .width(0.5.dp)
                        .fillMaxHeight()
                        .background(hairline)
                )
                Box(
                    Modifier
                        .width(laneW)
                        .fillMaxHeight()
                        .clipToBounds()
                        .background(palette.timelineRulerBg)
                        .then(laneGestureModifier)
                ) {
                    Canvas(Modifier.fillMaxSize()) {
                        val halfPx = size.width / 2f
                        val ppsPx = pps * density.density
                        val playhead = store.playheadSec
                        val visStart = max(0.0, playhead - (halfPx / ppsPx) - rulerScale.majorIntervalSeconds)
                        val visEnd = playhead + (halfPx / ppsPx) + rulerScale.majorIntervalSeconds

                        val majorColor = palette.textMuted.copy(alpha = 0.58f)
                        val minorColor = palette.textMuted.copy(alpha = 0.24f)
                        val tickStartIdx = floor(visStart / rulerScale.minorIntervalSeconds).toInt().coerceAtLeast(0)
                        val tickEndIdx = ceil(visEnd / rulerScale.minorIntervalSeconds).toInt()
                        val baselineY = size.height

                        for (i in tickStartIdx..tickEndIdx) {
                            val sec = i * rulerScale.minorIntervalSeconds
                            val x = halfPx + ((sec - playhead) * ppsPx).toFloat()
                            if (x < -80f || x > size.width + 80f) continue
                            val ratio = sec / rulerScale.majorIntervalSeconds
                            val isMajor = abs(ratio - ratio.roundToInt()) < 0.02
                            val tickH = if (isMajor) 7.dp.toPx() else 3.5.dp.toPx()
                            drawLine(
                                color = if (isMajor) majorColor else minorColor,
                                start = Offset(x, baselineY - tickH),
                                end = Offset(x, baselineY),
                                strokeWidth = 1.dp.toPx()
                            )
                            if (isMajor) {
                                val lbl = TimelineMath.formatRulerLabel(sec, project.fps, rulerScale.labelMode)
                                drawContext.canvas.nativeCanvas.drawText(
                                    lbl,
                                    x + 3.dp.toPx(),
                                    11.dp.toPx(),
                                    labelPaint
                                )
                            }
                        }
                    }
                    // High-zoom frame-cell indicator (desktop Playhead.tsx parity)
                    if (pxPerFrameDp >= TimelineMetrics.FRAME_CELL_MIN_DP_PER_FRAME) {
                        Box(
                            Modifier
                                .align(Alignment.BottomCenter)
                                .width(pxPerFrameDp.dp)
                                .height(TimelineMetrics.RulerHeight - 2.dp)
                                .background(palette.accentPrimary.copy(alpha = 0.18f))
                                .border(0.75.dp, palette.accentPrimary.copy(alpha = 0.65f))
                        )
                    }
                }
            }

            HorizontalDivider(thickness = 0.5.dp, color = hairline)

            // Single shared verticalScroll locks every track header pixel-for-pixel to its clip row (zero frame lag).
            Box(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(vScroll)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 8.dp),
                    verticalAlignment = Alignment.Top
                ) {
                    // Left Track Header Column
                    Column(
                        modifier = Modifier
                            .width(headerW)
                            .background(palette.surfaceCard),
                        verticalArrangement = Arrangement.spacedBy(TimelineMetrics.TrackGap)
                    ) {
                        sortedTracks.forEach { track ->
                            androidx.compose.runtime.key(track.id) {
                            val headerClips = project.clips.filter { it.trackId == track.id }
                            val spec = TimelineMath.trackSpec(track, project.tracks, headerClips)
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(spec.rowHeight)
                                    .background(if (track.locked) palette.warning.copy(alpha = 0.08f) else Color.Transparent)
                                    .clickable {
                                        actionTrack = track
                                        triggerHaptic(HapticFeedbackType.TextHandleMove)
                                    },
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Center
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                                ) {
                                    Icon(
                                        painter = painterResource(spec.iconRes),
                                        contentDescription = spec.badge,
                                        tint = if (track.locked) palette.warning else palette.textMuted.copy(alpha = 0.72f),
                                        modifier = Modifier.size(10.dp)
                                    )
                                    Text(
                                        spec.badge,
                                        color = if (track.hidden) palette.textMuted.copy(alpha = 0.45f) else palette.textMuted.copy(alpha = 0.8f),
                                        fontSize = 8.5.sp,
                                        fontWeight = FontWeight.Bold,
                                        letterSpacing = 0.4.sp
                                    )
                                    if (track.locked) {
                                        Icon(
                                            imageVector = Icons.Rounded.Lock,
                                            contentDescription = "Locked",
                                            tint = palette.warning,
                                            modifier = Modifier.size(8.dp)
                                        )
                                    } else if (track.hidden) {
                                        Icon(
                                            imageVector = Icons.Rounded.VisibilityOff,
                                            contentDescription = "Hidden",
                                            tint = palette.textMuted.copy(alpha = 0.6f),
                                            modifier = Modifier.size(8.dp)
                                        )
                                    }
                                }
                                if (spec.isAudio || track.type == TrackType.VIDEO) {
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
                                            tint = if (track.muted) palette.danger else palette.textMuted.copy(alpha = 0.7f),
                                            modifier = Modifier.size(12.dp)
                                        )
                                    }
                                }
                            }
                            }
                        }
                    }

                    Box(
                        Modifier
                            .width(0.5.dp)
                            .background(hairline)
                    )

                    // Right Track Lanes Viewport (clipped strictly to laneW)
                    Box(
                        modifier = Modifier
                            .width(laneW)
                            .heightIn(min = (tracksViewportH - 16.dp).coerceAtLeast(0.dp))
                            .clipToBounds()
                            .then(laneGestureModifier)
                    ) {
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(TimelineMetrics.TrackGap)
                        ) {
                            sortedTracks.forEach { track ->
                                androidx.compose.runtime.key(track.id) {
                                val trackClips = project.clips
                                    .filter { it.trackId == track.id }
                                    .sortedBy { it.startTimeSec }
                                val spec = TimelineMath.trackSpec(track, project.tracks, trackClips)
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(spec.rowHeight)
                                        .graphicsLayer {
                                            alpha = when {
                                                track.hidden -> 0.35f
                                                track.locked -> 0.62f
                                                else -> 1f
                                            }
                                        }
                                ) {
                                    // Explicit Gap Pills (`Close Gap`, desktop gapEngine.ts parity)
                                    if (!track.locked) {
                                        TimelineRules.detectGaps(track.id, project.clips).forEach { gap ->
                                            val gapWDp = (gap.durationSec * pps).toFloat()
                                            if (gapWDp >= 40f && gap.endTimeSec >= cullMinSec && gap.startTimeSec <= cullMaxSec) {
                                                Box(
                                                    modifier = Modifier
                                                        .offset(x = halfW + ((gap.startTimeSec - store.playheadSec) * pps).toFloat().dp + 2.dp)
                                                        .width((gapWDp - 4f).coerceAtLeast(28f).dp)
                                                        .height((spec.clipHeight.value - 8f).coerceAtLeast(20f).dp)
                                                        .align(Alignment.CenterStart)
                                                        .clip(RoundedCornerShape(5.dp))
                                                        .background(palette.surfaceRaised.copy(alpha = 0.45f))
                                                        .border(0.75.dp, palette.borderDefault.copy(alpha = 0.7f), RoundedCornerShape(5.dp))
                                                        .clickable {
                                                            store.closeGap(gap.trackId, gap.startTimeSec, gap.durationSec)
                                                            triggerHaptic(HapticFeedbackType.TextHandleMove)
                                                        },
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Text(
                                                        if (gapWDp >= 74f) "Close Gap" else "×",
                                                        color = palette.textMuted.copy(alpha = 0.85f),
                                                        fontSize = 8.5.sp,
                                                        fontWeight = FontWeight.SemiBold,
                                                        maxLines = 1
                                                    )
                                                }
                                            }
                                        }
                                    }
                                    trackClips.forEach { clip ->
                                        val clipEnd = clip.startTimeSec + clip.durationSec
                                        val keepAlive = store.selectedClipId == clip.id || isClipDragging || isTrimmingAny
                                        if (!keepAlive && clipEnd < cullMinSec) return@forEach
                                        if (!keepAlive && clip.startTimeSec > cullMaxSec) return@forEach
                                        // Vertically centered inside rowHeight to match header badge, gap pills & iOS ZStack.
                                        androidx.compose.runtime.key(clip.id) {
                                        Box(modifier = Modifier.align(Alignment.CenterStart)) {
                                            TimelineClipPill(
                                                clip = clip,
                                                sourceTrack = track,
                                                displayTracks = sortedTracks,
                                                rowHeightsDp = rowHeightsDp,
                                                trackType = track.type,
                                                clipHeight = spec.clipHeight,
                                                selected = store.selectedClipId == clip.id,
                                                isLocked = track.locked,
                                                fps = project.fps,
                                                isPlaying = store.isPlaying,
                                                pps = pps,
                                                halfW = halfW,
                                                laneWidthDp = laneW.value,
                                                lanePointerRef = lanePointerRef,
                                                playheadSec = store.playheadSec,
                                                cullMinSec = cullMinSec,
                                                cullMaxSec = cullMaxSec,
                                                viewportStartSec = viewportStartSec,
                                                viewportEndSec = viewportEndSec,
                                                onTap = {
                                                    store.selectedClipId = if (store.selectedClipId == clip.id) null else clip.id
                                                    store.isOverlayToolbarOpen = false
                                                    triggerHaptic(HapticFeedbackType.TextHandleMove)
                                                },
                                                onDragActiveChange = { active ->
                                                    isClipDragging = active
                                                    if (!active) autoScrollVelPx = 0f
                                                    if (active) {
                                                        store.isPlaying = false
                                                        store.selectedClipId = clip.id
                                                        triggerHaptic(HapticFeedbackType.LongPress)
                                                    }
                                                },
                                                onTrimActiveChange = { active ->
                                                    isTrimmingAny = active
                                                    if (!active) autoScrollVelPx = 0f
                                                    if (active) {
                                                        store.isPlaying = false
                                                    }
                                                },
                                                onAutoScrollVelocity = { velPx ->
                                                    autoScrollVelPx = velPx
                                                },
                                                onMovePreview = { rawSec ->
                                                    val res = TimelineRules.evaluateDragSnap(
                                                        candidateStartSec = rawSec,
                                                        clipDurationSec = clip.durationSec,
                                                        ignoreClipId = clip.id,
                                                        clips = project.clips,
                                                        tracks = project.tracks,
                                                        playheadSec = store.playheadSec,
                                                        sequenceEndSec = project.totalDurationSec,
                                                        pixelsPerSecond = pps,
                                                        snapEnabled = store.scenario.magneticSnapEnabled,
                                                        currentAnchorSec = snapAnchorSec
                                                    )
                                                    snapAnchorSec = res.anchorSec
                                                    snapGuideSec = res.guideTimeSec
                                                    if (res.snapped && lastSnapSec != res.guideTimeSec) {
                                                        triggerHaptic(HapticFeedbackType.TextHandleMove)
                                                    }
                                                    lastSnapSec = res.guideTimeSec
                                                    res.startTimeSec
                                                },
                                                onMoveCommit = { newStart, newTrackIdx ->
                                                    snapGuideSec = null
                                                    snapAnchorSec = null
                                                    lastSnapSec = null
                                                    store.moveClip(clip.id, newStart, newTrackIdx)
                                                    triggerHaptic(HapticFeedbackType.LongPress)
                                                },
                                                onTrimLive = { t ->
                                                    trimMagnifierVisible = true
                                                    trimMagnifierTime = t
                                                },
                                                onTrimCommit = { ns, nd, nt ->
                                                    trimMagnifierVisible = false
                                                    store.trimClip(clip.id, ns, nd, nt)
                                                    triggerHaptic(HapticFeedbackType.TextHandleMove)
                                                },
                                                onLockedFeedback = { store.showToast("Track is locked") }
                                            )
                                        }
                                        }
                                    }

                                    // Transition cut badges between adjacent video clips (only if visible)
                                    if (track.type == TrackType.VIDEO && trackClips.size > 1) {
                                        for (i in 0 until trackClips.size - 1) {
                                            val a = trackClips[i]
                                            val b = trackClips[i + 1]
                                            val gap = b.startTimeSec - (a.startTimeSec + a.durationSec)
                                            val cutSec = a.startTimeSec + a.durationSec
                                            if (gap in -0.1..0.35 && cutSec in cullMinSec..cullMaxSec) {
                                                val cutX = halfW + ((cutSec - store.playheadSec) * pps).toFloat().dp
                                                val hasTrans = !a.transitionAfter.isNullOrEmpty()
                                                Box(
                                                    modifier = Modifier
                                                        .offset(x = cutX - 10.dp)
                                                        .align(Alignment.CenterStart)
                                                        .size(20.dp)
                                                        .clip(RoundedCornerShape(5.dp))
                                                        .background(if (hasTrans) palette.accentPrimary else palette.surfaceFloating)
                                                        .border(0.75.dp, Color.White.copy(alpha = 0.55f), RoundedCornerShape(5.dp))
                                                        .clickable {
                                                            store.selectedClipId = a.id
                                                            store.activeCatalogKind = CatalogKind.TRANSITION
                                                            store.activeSheet = EditorSheet.CATALOG
                                                        },
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Icon(
                                                        painter = painterResource(ClypraIcons.TransitionsTab),
                                                        contentDescription = "Transition",
                                                        tint = if (hasTrans) palette.accentOnPrimary else palette.textPrimary,
                                                        modifier = Modifier.size(11.dp)
                                                    )
                                                }
                                            }
                                        }
                                    }

                                    // Trailing '+' Add Clip tile on primary video track (only if visible)
                                    if (track.type == TrackType.VIDEO) {
                                        val endSec = trackClips.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0
                                        if (endSec in (cullMinSec - 1.0)..(cullMaxSec + 1.0)) {
                                            Box(
                                                modifier = Modifier
                                                    .offset(x = halfW + ((endSec - store.playheadSec) * pps).toFloat().dp + 8.dp)
                                                    .size(34.dp, 38.dp)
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
                            }
                        }

                        // Magnetic Snap Guide spanning all tracks (in viewport space)
                        snapGuideSec?.let { sec ->
                            if (sec in cullMinSec..cullMaxSec) {
                                Box(
                                    modifier = Modifier
                                        .matchParentSize()
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .offset(x = halfW + ((sec - store.playheadSec) * pps).toFloat().dp)
                                            .width(2.dp)
                                            .fillMaxHeight()
                                            .background(palette.timelineSnapGuide)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Playhead pinned at EXACT center of lane area (`headerW + 0.5dp + laneW / 2`)
        Column(
            modifier = Modifier
                .align(Alignment.TopStart)
                .offset(x = headerW + 0.5.dp + halfW - 5.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Box(
                modifier = Modifier
                    .padding(top = minimapH + 15.dp)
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
                    .align(Alignment.TopStart)
                    .offset(x = headerW + halfW - 60.dp, y = 30.dp)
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
    }

    actionTrack?.let { tr ->
        TrackActionSheet(
            store = store,
            track = tr,
            onDismiss = { actionTrack = null }
        )
    }

    if (store.showClipActions) {
        val sel = store.selectedClip
        if (sel != null) {
            ClipActionSheet(
                store = store,
                clip = sel,
                onDismiss = { store.showClipActions = false }
            )
        } else {
            store.showClipActions = false
        }
    }
}

/** Mobile touch alternative to desktop `ClipContextMenu.tsx` (24dp radius). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ClipActionSheet(
    store: PrototypeStore,
    clip: Clip,
    onDismiss: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var renameDraft by remember(clip.id) { mutableStateOf(clip.name) }
    val canJoin = store.activeProject?.let { TimelineRules.findJoinableNextClip(clip, it.clips) != null } == true

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { com.clypra.mobile.prototype.ui.editor.sheets.SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 18.dp, vertical = 6.dp)
                .padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Clip Actions", color = palette.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Box(
                    modifier = Modifier
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(palette.surfaceRaised)
                        .clickable(onClick = onDismiss),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = "Close", tint = palette.textMuted, modifier = Modifier.size(14.dp))
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = renameDraft,
                    onValueChange = { renameDraft = it },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                Button(
                    onClick = { store.renameClip(clip.id, renameDraft); onDismiss() },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                ) { Text("Save", fontWeight = FontWeight.Bold) }
            }
            TrackActionRow(Icons.Rounded.ContentCut, "Split at Playhead", palette.textPrimary) { store.selectedClipId = clip.id; store.splitSelectedClip(); onDismiss() }
            TrackActionRow(Icons.AutoMirrored.Rounded.CallSplit, "Split All at Playhead", palette.textPrimary) { store.splitAllAtPlayhead(); onDismiss() }
            TrackActionRow(Icons.Rounded.FirstPage, "Trim Start to Playhead", palette.textPrimary) { store.selectedClipId = clip.id; store.trimStartToPlayhead(); onDismiss() }
            TrackActionRow(Icons.AutoMirrored.Rounded.LastPage, "Trim End to Playhead", palette.textPrimary) { store.selectedClipId = clip.id; store.trimEndToPlayhead(); onDismiss() }
            if (canJoin) {
                TrackActionRow(Icons.Rounded.Link, "Join Adjacent Clip", palette.accentPrimary) { store.joinClipWithNext(clip.id); onDismiss() }
            }
            TrackActionRow(Icons.Rounded.ContentCopy, "Duplicate Clip", palette.textPrimary) { store.selectedClipId = clip.id; store.duplicateSelectedClip(false); onDismiss() }
            TrackActionRow(Icons.Rounded.HorizontalRule, "Close All Gaps", palette.textPrimary) { store.closeAllGaps(); onDismiss() }
            TrackActionRow(Icons.Rounded.DeleteSweep, "Ripple Delete", palette.danger) { store.selectedClipId = clip.id; store.rippleDeleteSelectedClip(); onDismiss() }
            TrackActionRow(Icons.Rounded.DeleteOutline, "Delete Clip", palette.danger) { store.selectedClipId = clip.id; store.deleteSelectedClip(); onDismiss() }
        }
    }
}

/** Mobile touch alternative to desktop `TrackContextMenu.tsx` (24dp radius). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TrackActionSheet(
    store: PrototypeStore,
    track: Track,
    onDismiss: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { com.clypra.mobile.prototype.ui.editor.sheets.SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 18.dp, vertical = 8.dp)
                .padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(track.name, color = palette.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.weight(1f))
                Box(
                    modifier = Modifier
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(palette.surfaceRaised)
                        .clickable(onClick = onDismiss),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = "Close", tint = palette.textMuted, modifier = Modifier.size(14.dp))
                }
            }
            TrackActionRow(
                icon = if (track.locked) Icons.Rounded.LockOpen else Icons.Rounded.Lock,
                label = if (track.locked) "Unlock Track" else "Lock Track",
                tint = palette.textPrimary
            ) { store.toggleTrackLock(track.id); onDismiss() }
            TrackActionRow(
                icon = if (track.muted) Icons.AutoMirrored.Rounded.VolumeUp else Icons.AutoMirrored.Rounded.VolumeOff,
                label = if (track.muted) "Unmute Track" else "Mute Track",
                tint = palette.textPrimary
            ) { store.toggleTrackMute(track.id); onDismiss() }
            TrackActionRow(
                icon = if (track.hidden) Icons.Rounded.Visibility else Icons.Rounded.VisibilityOff,
                label = if (track.hidden) "Show Track" else "Hide Track",
                tint = palette.textPrimary
            ) { store.toggleTrackVisibility(track.id); onDismiss() }
            TrackActionRow(
                icon = Icons.Rounded.HorizontalRule,
                label = "Close Track Gaps",
                tint = palette.textPrimary
            ) { store.closeAllGaps(track.id); onDismiss() }
            TrackActionRow(
                icon = Icons.Rounded.DeleteOutline,
                label = "Clear All Clips on Track",
                tint = palette.danger
            ) { store.deleteAllClipsOnTrack(track.id); onDismiss() }
        }
    }
}

@Composable
private fun TrackActionRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    tint: Color,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(44.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(palette.surfaceRaised)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
        Text(label, color = tint, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun TimelineClipPill(
    clip: Clip,
    sourceTrack: Track,
    displayTracks: List<Track>,
    rowHeightsDp: List<Float>,
    trackType: TrackType,
    clipHeight: androidx.compose.ui.unit.Dp,
    selected: Boolean,
    isLocked: Boolean,
    fps: Int,
    isPlaying: Boolean,
    pps: Float,
    halfW: androidx.compose.ui.unit.Dp,
    laneWidthDp: Float,
    lanePointerRef: LanePointerRef,
    playheadSec: Double,
    cullMinSec: Double,
    cullMaxSec: Double,
    viewportStartSec: Double,
    viewportEndSec: Double,
    onTap: () -> Unit,
    onDragActiveChange: (Boolean) -> Unit,
    onTrimActiveChange: (Boolean) -> Unit,
    onAutoScrollVelocity: (Float) -> Unit,
    onMovePreview: (Double) -> Double,
    onMoveCommit: (Double, Int) -> Unit,
    onTrimLive: (Double) -> Unit,
    onTrimCommit: (Double, Double, Double) -> Unit,
    onLockedFeedback: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val fill = when (trackType) {
        TrackType.VIDEO -> palette.trackVideoFill
        TrackType.OVERLAY -> palette.trackOverlayFill
        TrackType.AUDIO -> palette.trackAudioFill
        TrackType.TEXT -> palette.trackTextFill
        TrackType.CAPTION -> palette.trackCaptionFill
        TrackType.FILTER -> palette.trackFilterFill
    }
    val borderColor = if (selected) Color.White else when {
        clip.isMissing -> palette.danger
        trackType == TrackType.VIDEO -> palette.trackVideoBorder
        trackType == TrackType.OVERLAY -> palette.trackOverlayBorder
        trackType == TrackType.AUDIO -> palette.trackAudioBorder
        trackType == TrackType.TEXT -> palette.trackTextBorder
        trackType == TrackType.FILTER -> palette.trackFilterFill.copy(alpha = 0.9f)
        else -> palette.trackCaptionBorder
    }

    val density = LocalDensity.current.density
    var dragOffsetY by remember { mutableFloatStateOf(0f) }
    var isHeldDragging by remember { mutableStateOf(false) }
    var isTrimmingLeft by remember { mutableStateOf(false) }
    var isTrimmingRight by remember { mutableStateOf(false) }
    var liveMoveStartSec by remember { mutableStateOf<Double?>(null) }
    var trimDeltaLeftSec by remember { mutableDoubleStateOf(0.0) }
    var trimDeltaRightSec by remember { mutableDoubleStateOf(0.0) }

    // Shared drag anchor in immobile lane-viewport coordinates (0..laneW) — zero layout feedback loop!
    var anchorFingerLaneX by remember { mutableFloatStateOf(0f) }
    var anchorPlayheadSec by remember { mutableDoubleStateOf(0.0) }
    var anchorClipStartSec by remember { mutableDoubleStateOf(0.0) }
    var anchorClipDurSec by remember { mutableDoubleStateOf(0.0) }
    var anchorClipTrimSec by remember { mutableDoubleStateOf(0.0) }

    val latestLaneWidthDp by rememberUpdatedState(laneWidthDp)
    val latestDensity by rememberUpdatedState(density)
    val latestPlayheadSec by rememberUpdatedState(playheadSec)
    val latestClip by rememberUpdatedState(clip)
    val latestFps by rememberUpdatedState(fps)
    val latestOnTap by rememberUpdatedState(onTap)
    val latestOnDragActive by rememberUpdatedState(onDragActiveChange)
    val latestOnTrimActive by rememberUpdatedState(onTrimActiveChange)
    val latestOnAutoScroll by rememberUpdatedState(onAutoScrollVelocity)
    val latestOnMovePreview by rememberUpdatedState(onMovePreview)
    val latestOnMoveCommit by rememberUpdatedState(onMoveCommit)
    val latestOnTrimLive by rememberUpdatedState(onTrimLive)
    val latestOnTrimCommit by rememberUpdatedState(onTrimCommit)
    val latestClipStart by rememberUpdatedState(clip.startTimeSec)
    val latestPps by rememberUpdatedState(pps)
    val latestSourceTrack by rememberUpdatedState(sourceTrack)
    val latestDisplayTracks by rememberUpdatedState(displayTracks)
    val latestRowHeightsDp by rememberUpdatedState(rowHeightsDp)
    val latestIsLocked by rememberUpdatedState(isLocked)
    val latestIsTrimmingLeft by rememberUpdatedState(isTrimmingLeft)
    val latestIsTrimmingRight by rememberUpdatedState(isTrimmingRight)

    fun edgeScrollVelocityPx(fingerLaneX: Float): Float {
        val localDp = fingerLaneX / max(1f, latestDensity)
        val laneDp = latestLaneWidthDp
        val edgeDp = 44f
        if (laneDp <= edgeDp * 2f) return 0f
        return when {
            localDp < edgeDp -> {
                val t = ((edgeDp - localDp) / edgeDp).coerceIn(0f, 1f)
                -(36f + 290f * t * t) * latestDensity
            }
            localDp > laneDp - edgeDp -> {
                val t = ((localDp - (laneDp - edgeDp)) / edgeDp).coerceIn(0f, 1f)
                (36f + 290f * t * t) * latestDensity
            }
            else -> 0f
        }
    }

    // Recompute live move / trim position ONLY when auto-scroll actually moves `playheadSec`.
    LaunchedEffect(playheadSec, isHeldDragging, isTrimmingLeft, isTrimmingRight) {
        if (!isHeldDragging && !isTrimmingLeft && !isTrimmingRight) return@LaunchedEffect
        val scrollSec = playheadSec - anchorPlayheadSec
        if (abs(scrollSec) < 0.0005) return@LaunchedEffect
        val fingerSec = ((lanePointerRef.x - anchorFingerLaneX) / max(1f, latestDensity)) / max(1f, latestPps)
        val totalDeltaSec = fingerSec + scrollSec
        val baseClip = latestClip
        val spd = max(0.1, baseClip.speed.toDouble())
        val minD = TimelineRules.minClipDuration(latestFps)
        when {
            isHeldDragging -> {
                val raw = max(0.0, anchorClipStartSec + totalDeltaSec)
                liveMoveStartSec = latestOnMovePreview(raw)
            }
            isTrimmingLeft -> {
                val maxExtendLeft = anchorClipTrimSec / spd
                val applied = totalDeltaSec.coerceIn(-maxExtendLeft, anchorClipDurSec - minD)
                trimDeltaLeftSec = applied
                latestOnTrimLive(max(0.0, anchorClipStartSec + applied))
            }
            isTrimmingRight -> {
                val clamped = TimelineRules.clampTrim(
                    clip = baseClip.copy(
                        startTimeSec = anchorClipStartSec,
                        durationSec = anchorClipDurSec,
                        trimStartSec = anchorClipTrimSec
                    ),
                    newStartSec = anchorClipStartSec,
                    newDurationSec = anchorClipDurSec + totalDeltaSec,
                    newTrimStartSec = anchorClipTrimSec,
                    fps = latestFps
                )
                trimDeltaRightSec = clamped.durationSec - anchorClipDurSec
                latestOnTrimLive(max(minD, anchorClipStartSec + clamped.durationSec))
            }
        }
    }

    val effStartSec = liveMoveStartSec ?: max(0.0, clip.startTimeSec + trimDeltaLeftSec)
    val effDurSec = if (liveMoveStartSec != null) clip.durationSec else max(0.3, clip.durationSec - trimDeltaLeftSec + trimDeltaRightSec)
    val effEndSec = effStartSec + effDurSec
    // Clamp rendered box strictly to viewport window so Compose `Constraints` NEVER overflows!
    val visStartSec = max(effStartSec, cullMinSec)
    val visEndSec = min(effEndSec, cullMaxSec)
    val showLeftEdge = effStartSec >= cullMinSec
    val showRightEdge = effEndSec <= cullMaxSec
    val widthDp = max(30.0, (visEndSec - visStartSec) * pps).dp
    val leftDp = halfW + ((visStartSec - playheadSec) * pps).toFloat().dp
    val pillShape = RoundedCornerShape(
        topStart = if (showLeftEdge) TimelineMetrics.ClipCornerRadius else 0.dp,
        bottomStart = if (showLeftEdge) TimelineMetrics.ClipCornerRadius else 0.dp,
        topEnd = if (showRightEdge) TimelineMetrics.ClipCornerRadius else 0.dp,
        bottomEnd = if (showRightEdge) TimelineMetrics.ClipCornerRadius else 0.dp
    )

    Box(
        modifier = Modifier
            .offset(x = leftDp)
            .offset { IntOffset(0, dragOffsetY.roundToInt()) }
            .zIndex(if (isHeldDragging || isTrimmingLeft || isTrimmingRight) 10f else if (selected) 2f else 0f)
            .graphicsLayer {
                val lift = if (isHeldDragging) 1.04f else 1f
                scaleX = lift
                scaleY = lift
                alpha = if (isHeldDragging) 0.94f else 1f
            }
            // Allow `widthDp` (up to `laneW + 96dp`) to exceed `laneW` without Compose clamping it
            // and leaving a `48dp` gap on the right edge when `leftDp < 0`.
            .wrapContentWidth(align = Alignment.Start, unbounded = true)
            .width(widthDp)
            .height(clipHeight)
            .clip(pillShape)
            .background(
                Brush.verticalGradient(
                    colors = listOf(lerp(fill, Color.White, 0.08f), lerp(fill, Color.Black, 0.16f))
                )
            )
            .drawWithContent {
                drawContent()
                val strokePx = (if (selected || isHeldDragging) 2.dp else 0.75.dp).toPx()
                val strokeColor = borderColor.copy(alpha = if (selected || isHeldDragging) 1f else 0.75f)
                val half = strokePx * 0.5f
                val r = TimelineMetrics.ClipCornerRadius.toPx()
                val wPx = size.width
                val hPx = size.height
                val p = Path()
                // Only stroke true clip ends so mid-clip viewport cuts never show fake vertical seams.
                val tlR = if (showLeftEdge) r else 0f
                val trR = if (showRightEdge) r else 0f
                val brR = if (showRightEdge) r else 0f
                val blR = if (showLeftEdge) r else 0f
                // Top edge
                p.moveTo(if (showLeftEdge) tlR else 0f, half)
                p.lineTo(if (showRightEdge) wPx - trR else wPx, half)
                if (showRightEdge) {
                    p.quadraticTo(wPx - half, half, wPx - half, trR)
                    p.lineTo(wPx - half, hPx - brR)
                    p.quadraticTo(wPx - half, hPx - half, wPx - brR, hPx - half)
                }
                // Bottom edge
                p.moveTo(if (showRightEdge) wPx - brR else wPx, hPx - half)
                p.lineTo(if (showLeftEdge) blR else 0f, hPx - half)
                if (showLeftEdge) {
                    p.quadraticTo(half, hPx - half, half, hPx - blR)
                    p.lineTo(half, tlR)
                    p.quadraticTo(half, half, tlR, half)
                }
                drawPath(path = p, color = strokeColor, style = Stroke(width = strokePx))
            }
            .pointerInput(clip.id) {
                val holdSlop = viewConfiguration.touchSlop * 1.35f
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = true)
                    val downPos = down.position
                    val holdTimeoutMs = 220L
                    var cancelledBeforeHold = false

                    // Wait up to 220ms for either: release (tap), large movement (timeline scroll), or hold!
                    val outcome = withTimeoutOrNull(holdTimeoutMs) {
                        while (true) {
                            val event = awaitPointerEvent()
                            val change = event.changes.firstOrNull { it.id == down.id } ?: return@withTimeoutOrNull "up"
                            if (change.isConsumed || latestIsTrimmingLeft || latestIsTrimmingRight || event.changes.count { it.pressed } >= 2) {
                                cancelledBeforeHold = true
                                return@withTimeoutOrNull "yield"
                            }
                            if (!change.pressed) return@withTimeoutOrNull "up"
                            val dist = (change.position - downPos).getDistance()
                            if (dist > holdSlop) {
                                cancelledBeforeHold = true
                                return@withTimeoutOrNull "yield"
                            }
                        }
                    }

                    if (outcome == "up") {
                        latestOnTap()
                        return@awaitEachGesture
                    }
                    if (cancelledBeforeHold || outcome == "yield" || latestIsTrimmingLeft || latestIsTrimmingRight) {
                        return@awaitEachGesture
                    }

                    // Hold threshold reached! Claim pointer exclusively and move clip freely.
                    if (latestIsLocked) {
                        onLockedFeedback()
                        return@awaitEachGesture
                    }
                    anchorFingerLaneX = lanePointerRef.x
                    anchorPlayheadSec = latestPlayheadSec
                    anchorClipStartSec = latestClip.startTimeSec
                    anchorClipDurSec = latestClip.durationSec
                    anchorClipTrimSec = latestClip.trimStartSec
                    liveMoveStartSec = latestClip.startTimeSec
                    isHeldDragging = true
                    latestOnDragActive(true)
                    runCatching {
                        timelineDevLog.devLog(
                            "timeline", "info", "move_start",
                            String.format(Locale.US, "{\"clip\":\"%s\",\"laneX\":%.1f,\"ph\":%.3f,\"start\":%.3f}", latestClip.id, anchorFingerLaneX, anchorPlayheadSec, anchorClipStartSec)
                        )
                    }
                    try {
                        while (true) {
                            val event = awaitPointerEvent()
                            val change = event.changes.firstOrNull { it.id == down.id } ?: break
                            if (!change.pressed) {
                                change.consume()
                                break
                            }
                            val dy = change.position.y - change.previousPosition.y
                            change.consume()
                            dragOffsetY += dy
                            val curLaneX = lanePointerRef.x
                            latestOnAutoScroll(edgeScrollVelocityPx(curLaneX))
                            val fingerSec = ((curLaneX - anchorFingerLaneX) / max(1f, latestDensity)) / max(1f, latestPps)
                            val scrollSec = latestPlayheadSec - anchorPlayheadSec
                            val rawStart = max(0.0, anchorClipStartSec + fingerSec + scrollSec)
                            liveMoveStartSec = latestOnMovePreview(rawStart)
                        }
                        val finalFingerSec = ((lanePointerRef.x - anchorFingerLaneX) / max(1f, latestDensity)) / max(1f, latestPps)
                        val finalScrollSec = latestPlayheadSec - anchorPlayheadSec
                        val rawStart = max(0.0, anchorClipStartSec + finalFingerSec + finalScrollSec)
                        val snapped = latestOnMovePreview(rawStart)
                        val dragOffsetYDp = dragOffsetY / max(1f, latestDensity)
                        val newTrack = TimelineRules.resolveDropTrackIndex(
                            sourceTrack = latestSourceTrack,
                            clipKind = latestClip.kind,
                            dragOffsetYDp = dragOffsetYDp,
                            displayTracks = latestDisplayTracks,
                            rowHeightsDp = latestRowHeightsDp,
                            trackGapDp = TimelineMetrics.TrackGap.value
                        )
                        runCatching {
                            timelineDevLog.devLog(
                                "timeline", "info", "move_end",
                                String.format(Locale.US, "{\"clip\":\"%s\",\"start\":%.3f,\"trackIdx\":%d,\"fingerSec\":%.3f,\"scrollSec\":%.3f}", latestClip.id, snapped, newTrack, finalFingerSec, finalScrollSec)
                            )
                        }
                        dragOffsetY = 0f
                        liveMoveStartSec = null
                        latestOnAutoScroll(0f)
                        latestOnMoveCommit(snapped, newTrack)
                    } finally {
                        dragOffsetY = 0f
                        liveMoveStartSec = null
                        isHeldDragging = false
                        latestOnAutoScroll(0f)
                        latestOnDragActive(false)
                    }
                }
            }
    ) {
        // True viewport-culled filmstrip tiles in clamped clip-window coordinates
        when (trackType) {
            TrackType.VIDEO, TrackType.OVERLAY -> {
                val tileW = 46f
                val fullWidthDp = max(30.0, effDurSec * pps)
                val frameCount = ceil(fullWidthDp / tileW).toInt().coerceAtLeast(1)
                val isImageClip = clip.kind == ClipKind.IMAGE
                val realPath = clip.mediaAssetId?.takeIf {
                    it.startsWith("/") && (clip.kind == ClipKind.VIDEO || isImageClip)
                }
                val maxSampleSec = clip.mediaDurationSec?.let { max(0.0, it - 0.05) }
                val clipOpenedAtMs = remember(realPath) { android.os.SystemClock.elapsedRealtime() }
                val tileStartIdx = floor(((visStartSec - effStartSec) * pps) / tileW).toInt().coerceIn(0, frameCount - 1)
                val tileEndIdx = ceil(((visEndSec - effStartSec) * pps) / tileW).toInt().coerceIn(0, frameCount - 1)

                Box(Modifier.fillMaxSize()) {
                    for (idx in tileStartIdx..tileEndIdx) {
                        val tileSec = effStartSec + (idx * tileW) / max(1f, pps)
                        val tileX = ((tileSec - visStartSec) * pps).toFloat().dp
                        val rawSampleSec = clip.trimStartSec + (effDurSec * (idx + 0.5) / frameCount)
                        val clampedSampleSec = maxSampleSec?.let { rawSampleSec.coerceIn(0.0, it) } ?: max(0.0, rawSampleSec)
                        val bucketMs = if (isImageClip) -1 else (clampedSampleSec * 2.0).roundToInt() * 500
                        var thumb by remember(realPath, isImageClip, bucketMs) {
                            mutableStateOf(
                                realPath?.let { p ->
                                    if (isImageClip) StudioThumbnailLoader.getCachedLocal(p, 160)
                                    else RustFilmstripCache.getCached(p, bucketMs)
                                }
                            )
                        }
                        if (realPath != null && thumb == null && pps >= TimelineMetrics.LOW_ZOOM_FILMSTRIP_MIN_PPS) {
                            LaunchedEffect(realPath, isImageClip, bucketMs) {
                                // Yield initial CPU/decoder bandwidth so preview frame 0 renders first on cold open.
                                val remainingMs = 320L - (android.os.SystemClock.elapsedRealtime() - clipOpenedAtMs)
                                if (remainingMs > 0L) kotlinx.coroutines.delay(remainingMs)
                                if (isImageClip) {
                                    if (!isPlaying) {
                                        val loaded = withContext(Dispatchers.IO) {
                                            StudioThumbnailLoader.loadDownsampledLocalImage(realPath, 160)
                                        }
                                        if (loaded != null) thumb = loaded
                                    }
                                } else {
                                    // Stream live even during playback (proxy-backed + low-priority paced).
                                    // Retry briefly if the bounded queue is full so scrolling tiles never stay blank.
                                    var attempt = 0
                                    while (thumb == null && attempt < 8) {
                                        val loaded = kotlinx.coroutines.suspendCancellableCoroutine<Bitmap?> { cont ->
                                            RustFilmstripCache.getOrLoad(realPath, bucketMs, isPlaying = isPlaying) { bmp ->
                                                if (cont.isActive) cont.resumeWith(Result.success(bmp))
                                            }
                                        }
                                        if (loaded != null) {
                                            thumb = loaded
                                            break
                                        }
                                        attempt++
                                        kotlinx.coroutines.delay(95L)
                                    }
                                }
                            }
                        }
                        Box(
                            Modifier
                                .offset(x = tileX)
                                .width((tileW + 0.75f).dp)
                                .fillMaxHeight()
                        ) {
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
                val barPitchDp = 6f
                val totalBars = max(1, ceil((effDurSec * pps) / barPitchDp).toInt())
                val firstBar = floor(((visStartSec - effStartSec) * pps) / barPitchDp).toInt().coerceIn(0, totalBars - 1)
                val lastBar = ceil(((visEndSec - effStartSec) * pps) / barPitchDp).toInt().coerceIn(0, totalBars - 1)
                val heights = listOf(0.32f, 0.72f, 0.54f, 0.92f, 0.44f, 0.8f, 0.6f, 0.36f)
                Box(Modifier.fillMaxSize()) {
                    for (idx in firstBar..lastBar) {
                        val barSec = effStartSec + (idx * barPitchDp) / max(1f, pps)
                        val barX = ((barSec - visStartSec) * pps).toFloat().dp + 2.dp
                        val frac = heights[((clip.id.hashCode() + idx * 3) and Int.MAX_VALUE) % heights.size]
                        Box(
                            Modifier
                                .offset(x = barX)
                                .align(Alignment.CenterStart)
                                .width(2.dp)
                                .fillMaxHeight(frac * 0.72f)
                                .clip(CircleShape)
                                .background(Color.White.copy(alpha = 0.42f))
                        )
                    }
                }
            }
            else -> Unit
        }

        // Subtle scrim for crisp label & micro-badge legibility
        Box(
            Modifier
                .fillMaxWidth()
                .height(20.dp)
                .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.52f), Color.Transparent)))
        )

        // Sticky inline clip label + micro-badges pinned cleanly inside the visible leading edge
        val visibleLeftSec = playheadSec - (halfW.value / max(1f, pps)).toDouble()
        val stickyLeadPx = max(0.0, (visibleLeftSec - visStartSec) * pps).toFloat()
        val padStartDp = if (selected && !isLocked && showLeftEdge && stickyLeadPx < 1f) 15.dp else 6.dp
        val padEndDp = if (selected && !isLocked && showRightEdge) 15.dp else 6.dp
        val maxStickyDp = (widthDp.value - 72f).coerceAtLeast(0f)
        val stickyLeadDp = stickyLeadPx.coerceIn(0f, maxStickyDp).dp
        Row(
            modifier = Modifier
                .align(Alignment.TopStart)
                .fillMaxWidth()
                .padding(start = padStartDp + stickyLeadDp, end = padEndDp, top = 3.dp, bottom = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            Text(
                clip.name,
                color = Color.White.copy(alpha = 0.95f),
                fontSize = 9.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false)
            )
            if (widthDp >= 78.dp && clip.kind == ClipKind.FILTER) {
                ClipMicroBadge("${(clip.filterIntensity.coerceIn(0f, 1f) * 100f).toInt()}%", Color.Black.copy(alpha = 0.32f))
            } else if (widthDp >= 78.dp && clip.filterPreset != "None" && clip.filterPreset.isNotEmpty()) {
                ClipMicroBadge(clip.filterPreset, palette.success.copy(alpha = 0.78f))
            }
            if (widthDp >= 64.dp && abs(clip.speed - 1.0f) > 0.05f) {
                ClipMicroBadge(String.format(Locale.US, "%.1f×", clip.speed), Color.Black.copy(alpha = 0.58f))
            }
            if (clip.volume <= 0.01f && (trackType == TrackType.VIDEO || trackType == TrackType.AUDIO)) {
                Box(
                    Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .background(palette.danger.copy(alpha = 0.78f))
                        .padding(2.dp)
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.VolumeMute),
                        contentDescription = "Muted",
                        tint = Color.White,
                        modifier = Modifier.size(8.dp)
                    )
                }
            }
        }

        // Keyframe diamonds anchored strictly to true clip time (never drift on long clip scroll)
        clip.keyframes.forEach { kf ->
            val kfSec = effStartSec + kf.timeOffsetSec
            if (kfSec in visStartSec..visEndSec) {
                Icon(
                    Icons.Outlined.Diamond,
                    contentDescription = "Keyframe",
                    tint = palette.accentSoft,
                    modifier = Modifier
                        .offset(x = ((kfSec - visStartSec) * pps).toFloat().dp - 5.5.dp)
                        .align(Alignment.CenterStart)
                        .size(11.dp)
                )
            }
        }

        // Ergonomic rounded pill trim handles — claim pointer immediately on DOWN so parent move never steals!
        // Kept mounted while actively trimming so auto-scroll past viewport edges never cancels the gesture.
        if (selected && !isLocked && (showLeftEdge || isTrimmingLeft)) {
            TrimHandlePill(
                alignment = Alignment.CenterStart,
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .pointerInput(clip.id) {
                        awaitEachGesture {
                            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                            down.consume()
                            val pointerId = down.id
                            anchorFingerLaneX = lanePointerRef.x
                            anchorPlayheadSec = latestPlayheadSec
                            anchorClipStartSec = latestClip.startTimeSec
                            anchorClipDurSec = latestClip.durationSec
                            anchorClipTrimSec = latestClip.trimStartSec
                            isTrimmingLeft = true
                            latestOnTrimActive(true)
                            var lastLogMs = 0L
                            var moveCount = 0
                            runCatching {
                                timelineDevLog.devLog(
                                    "timeline", "info", "trim_start",
                                    String.format(Locale.US, "{\"side\":\"left\",\"clip\":\"%s\",\"laneX\":%.1f,\"ph\":%.3f,\"start\":%.3f,\"dur\":%.3f,\"trim\":%.3f,\"pps\":%.1f}", latestClip.id, anchorFingerLaneX, anchorPlayheadSec, anchorClipStartSec, anchorClipDurSec, anchorClipTrimSec, latestPps)
                                )
                            }
                            try {
                                while (true) {
                                    val event = awaitPointerEvent(pass = PointerEventPass.Initial)
                                    val change = event.changes.firstOrNull { it.id == pointerId } ?: break
                                    if (!change.pressed) {
                                        change.consume()
                                        break
                                    }
                                    change.consume()
                                    val curLaneX = lanePointerRef.x
                                    val vel = edgeScrollVelocityPx(curLaneX)
                                    latestOnAutoScroll(vel)
                                    val baseClip = latestClip
                                    val spd = max(0.1, baseClip.speed.toDouble())
                                    val minD = TimelineRules.minClipDuration(latestFps)
                                    val maxExtendLeft = anchorClipTrimSec / spd
                                    val fingerSec = ((curLaneX - anchorFingerLaneX) / max(1f, latestDensity)) / max(1f, latestPps)
                                    val scrollSec = latestPlayheadSec - anchorPlayheadSec
                                    val totalDelta = fingerSec + scrollSec
                                    val applied = totalDelta.coerceIn(-maxExtendLeft, anchorClipDurSec - minD)
                                    trimDeltaLeftSec = applied
                                    latestOnTrimLive(max(0.0, anchorClipStartSec + applied))
                                    moveCount++
                                    val nowMs = android.os.SystemClock.elapsedRealtime()
                                    if (nowMs - lastLogMs >= 120L) {
                                        lastLogMs = nowMs
                                        runCatching {
                                            timelineDevLog.devLog(
                                                "timeline", "info", "trim_tick",
                                                String.format(Locale.US, "{\"side\":\"left\",\"n\":%d,\"laneX\":%.1f,\"dxPx\":%.1f,\"scrollSec\":%.3f,\"applied\":%.3f,\"vel\":%.1f}", moveCount, curLaneX, curLaneX - anchorFingerLaneX, scrollSec, applied, vel)
                                            )
                                        }
                                    }
                                }
                                val baseClip = latestClip
                                val spd = max(0.1, baseClip.speed.toDouble())
                                val minD = TimelineRules.minClipDuration(latestFps)
                                val maxExtendLeft = anchorClipTrimSec / spd
                                val applied = trimDeltaLeftSec.coerceIn(-maxExtendLeft, anchorClipDurSec - minD)
                                runCatching {
                                    timelineDevLog.devLog(
                                        "timeline", "info", "trim_end",
                                        String.format(Locale.US, "{\"side\":\"left\",\"clip\":\"%s\",\"moves\":%d,\"applied\":%.3f,\"newStart\":%.3f,\"newDur\":%.3f}", latestClip.id, moveCount, applied, max(0.0, anchorClipStartSec + applied), max(minD, anchorClipDurSec - applied))
                                    )
                                }
                                trimDeltaLeftSec = 0.0
                                latestOnAutoScroll(0f)
                                latestOnTrimCommit(
                                    max(0.0, anchorClipStartSec + applied),
                                    max(minD, anchorClipDurSec - applied),
                                    max(0.0, anchorClipTrimSec + applied * spd)
                                )
                            } finally {
                                trimDeltaLeftSec = 0.0
                                isTrimmingLeft = false
                                latestOnAutoScroll(0f)
                                latestOnTrimActive(false)
                            }
                        }
                    }
            )
        }
        if (selected && !isLocked && (showRightEdge || isTrimmingRight)) {
            TrimHandlePill(
                alignment = Alignment.CenterEnd,
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .pointerInput(clip.id) {
                        awaitEachGesture {
                            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                            down.consume()
                            val pointerId = down.id
                            anchorFingerLaneX = lanePointerRef.x
                            anchorPlayheadSec = latestPlayheadSec
                            anchorClipStartSec = latestClip.startTimeSec
                            anchorClipDurSec = latestClip.durationSec
                            anchorClipTrimSec = latestClip.trimStartSec
                            isTrimmingRight = true
                            latestOnTrimActive(true)
                            var lastLogMs = 0L
                            var moveCount = 0
                            runCatching {
                                timelineDevLog.devLog(
                                    "timeline", "info", "trim_start",
                                    String.format(Locale.US, "{\"side\":\"right\",\"clip\":\"%s\",\"laneX\":%.1f,\"ph\":%.3f,\"start\":%.3f,\"dur\":%.3f,\"mediaDur\":%.3f,\"pps\":%.1f}", latestClip.id, anchorFingerLaneX, anchorPlayheadSec, anchorClipStartSec, anchorClipDurSec, latestClip.mediaDurationSec, latestPps)
                                )
                            }
                            try {
                                while (true) {
                                    val event = awaitPointerEvent(pass = PointerEventPass.Initial)
                                    val change = event.changes.firstOrNull { it.id == pointerId } ?: break
                                    if (!change.pressed) {
                                        change.consume()
                                        break
                                    }
                                    change.consume()
                                    val curLaneX = lanePointerRef.x
                                    val vel = edgeScrollVelocityPx(curLaneX)
                                    latestOnAutoScroll(vel)
                                    val baseClip = latestClip
                                    val minD = TimelineRules.minClipDuration(latestFps)
                                    val fingerSec = ((curLaneX - anchorFingerLaneX) / max(1f, latestDensity)) / max(1f, latestPps)
                                    val scrollSec = latestPlayheadSec - anchorPlayheadSec
                                    val totalDelta = fingerSec + scrollSec
                                    val clamped = TimelineRules.clampTrim(
                                        clip = baseClip.copy(
                                            startTimeSec = anchorClipStartSec,
                                            durationSec = anchorClipDurSec,
                                            trimStartSec = anchorClipTrimSec
                                        ),
                                        newStartSec = anchorClipStartSec,
                                        newDurationSec = anchorClipDurSec + totalDelta,
                                        newTrimStartSec = anchorClipTrimSec,
                                        fps = latestFps
                                    )
                                    trimDeltaRightSec = clamped.durationSec - anchorClipDurSec
                                    latestOnTrimLive(max(minD, anchorClipStartSec + clamped.durationSec))
                                    moveCount++
                                    val nowMs = android.os.SystemClock.elapsedRealtime()
                                    if (nowMs - lastLogMs >= 120L) {
                                        lastLogMs = nowMs
                                        runCatching {
                                            timelineDevLog.devLog(
                                                "timeline", "info", "trim_tick",
                                                String.format(Locale.US, "{\"side\":\"right\",\"n\":%d,\"laneX\":%.1f,\"dxPx\":%.1f,\"scrollSec\":%.3f,\"newDur\":%.3f,\"vel\":%.1f}", moveCount, curLaneX, curLaneX - anchorFingerLaneX, scrollSec, clamped.durationSec, vel)
                                            )
                                        }
                                    }
                                }
                                val minD = TimelineRules.minClipDuration(latestFps)
                                val finalDur = max(minD, anchorClipDurSec + trimDeltaRightSec)
                                runCatching {
                                    timelineDevLog.devLog(
                                        "timeline", "info", "trim_end",
                                        String.format(Locale.US, "{\"side\":\"right\",\"clip\":\"%s\",\"moves\":%d,\"newDur\":%.3f}", latestClip.id, moveCount, finalDur)
                                    )
                                }
                                trimDeltaRightSec = 0.0
                                latestOnAutoScroll(0f)
                                latestOnTrimCommit(anchorClipStartSec, finalDur, anchorClipTrimSec)
                            } finally {
                                trimDeltaRightSec = 0.0
                                isTrimmingRight = false
                                latestOnAutoScroll(0f)
                                latestOnTrimActive(false)
                            }
                        }
                    }
            )
        }
    }
}

@Composable
private fun ClipMicroBadge(text: String, bg: Color) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .background(bg)
            .padding(horizontal = 4.dp, vertical = 1.dp)
    ) {
        Text(text, color = Color.White, fontSize = 7.5.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

@Composable
private fun TrimHandlePill(alignment: Alignment, modifier: Modifier = Modifier) {
    val isStart = alignment == Alignment.CenterStart
    val shape = if (isStart) {
        RoundedCornerShape(topStart = TimelineMetrics.ClipCornerRadius, bottomStart = TimelineMetrics.ClipCornerRadius)
    } else {
        RoundedCornerShape(topEnd = TimelineMetrics.ClipCornerRadius, bottomEnd = TimelineMetrics.ClipCornerRadius)
    }
    // Outer box provides ergonomic 30dp thumb hit target around the crisp 12dp visual bar
    Box(
        modifier = modifier
            .width(TimelineMetrics.TrimHandleHitWidth)
            .fillMaxHeight(),
        contentAlignment = alignment
    ) {
        Box(
            modifier = Modifier
                .width(TimelineMetrics.TrimHandleVisualWidth)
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
}

/** Slim full-duration navigator strip (tap or drag anywhere to jump instantly across long timelines). */
@Composable
private fun TimelineOverviewMinimap(
    project: Project,
    playheadSec: Double,
    laneW: androidx.compose.ui.unit.Dp,
    pps: Float,
    headerW: androidx.compose.ui.unit.Dp,
    hairline: Color,
    onJump: (Double) -> Unit
) {
    val palette = LocalClypraPalette.current
    val totalDur = max(1.0, project.totalDurationSec)
    val latestTotalDur by rememberUpdatedState(totalDur)
    val latestOnJump by rememberUpdatedState(onJump)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(TimelineMetrics.MinimapHeight),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(
            modifier = Modifier
                .width(headerW)
                .fillMaxHeight()
                .background(palette.timelineRulerBg),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterHorizontally)
        ) {
            Icon(
                imageVector = Icons.Outlined.Map,
                contentDescription = null,
                tint = palette.textMuted.copy(alpha = 0.65f),
                modifier = Modifier.size(8.5.dp)
            )
            Text(
                text = "MAP",
                color = palette.textMuted.copy(alpha = 0.65f),
                fontSize = 7.5.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.5.sp
            )
        }
        Box(
            Modifier
                .width(0.5.dp)
                .fillMaxHeight()
                .background(hairline)
        )
        Canvas(
            modifier = Modifier
                .width(laneW)
                .fillMaxHeight()
                .background(palette.timelineRulerBg.copy(alpha = 0.88f))
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        val w = size.width.toFloat().coerceAtLeast(1f)
                        latestOnJump(((down.position.x / w).coerceIn(0f, 1f)) * latestTotalDur)
                        down.consume()
                        while (true) {
                            val event = awaitPointerEvent()
                            val ch = event.changes.firstOrNull { it.id == down.id } ?: break
                            if (!ch.pressed) break
                            latestOnJump(((ch.position.x / w).coerceIn(0f, 1f)) * latestTotalDur)
                            ch.consume()
                        }
                    }
                }
        ) {
            val w = size.width.coerceAtLeast(1f)
            val h = size.height
            for (clip in project.clips) {
                val x0 = (max(0.0, clip.startTimeSec) / totalDur).toFloat() * w
                val x1 = (min(totalDur, clip.startTimeSec + clip.durationSec) / totalDur).toFloat() * w
                val rw = max(2.dp.toPx(), x1 - x0)
                val (y, bh, col) = when (clip.kind) {
                    ClipKind.VIDEO, ClipKind.IMAGE -> Triple(h * 0.42f, 4.dp.toPx(), palette.accentPrimary.copy(alpha = 0.75f))
                    ClipKind.AUDIO -> Triple(h * 0.72f, 3.dp.toPx(), palette.success.copy(alpha = 0.70f))
                    ClipKind.TEXT, ClipKind.CAPTION -> Triple(h * 0.18f, 2.5.dp.toPx(), Color(0xFFFB923C).copy(alpha = 0.78f))
                    ClipKind.FILTER -> Triple(h * 0.30f, 2.5.dp.toPx(), palette.trackFilterFill.copy(alpha = 0.92f))
                }
                drawRoundRect(
                    color = col,
                    topLeft = Offset(x0, y),
                    size = Size(rw, bh),
                    cornerRadius = CornerRadius(1.2.dp.toPx())
                )
            }
            val visDur = (laneW.value / max(1f, pps)).toDouble()
            val vx0 = (max(0.0, playheadSec - visDur / 2.0) / totalDur).toFloat() * w
            val vx1 = (min(totalDur, playheadSec + visDur / 2.0) / totalDur).toFloat() * w
            val vw = max(6.dp.toPx(), vx1 - vx0).coerceAtMost(w)
            val clampedX = vx0.coerceIn(0f, (w - vw).coerceAtLeast(0f))
            drawRoundRect(
                color = palette.accentPrimary.copy(alpha = 0.14f),
                topLeft = Offset(clampedX, 1.5.dp.toPx()),
                size = Size(vw, (h - 3.dp.toPx()).coerceAtLeast(2f)),
                cornerRadius = CornerRadius(3.dp.toPx())
            )
            drawRoundRect(
                color = palette.accentPrimary.copy(alpha = 0.8f),
                topLeft = Offset(clampedX, 1.5.dp.toPx()),
                size = Size(vw, (h - 3.dp.toPx()).coerceAtLeast(2f)),
                cornerRadius = CornerRadius(3.dp.toPx()),
                style = Stroke(width = 1.dp.toPx())
            )
            val px = (playheadSec.coerceIn(0.0, totalDur) / totalDur).toFloat() * w
            drawRect(
                color = palette.timelinePlayhead,
                topLeft = Offset(px - 0.75.dp.toPx(), 0f),
                size = Size(1.5.dp.toPx(), h)
            )
        }
    }
}
