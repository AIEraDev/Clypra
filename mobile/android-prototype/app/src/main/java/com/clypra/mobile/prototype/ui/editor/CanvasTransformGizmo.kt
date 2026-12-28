package com.clypra.mobile.prototype.ui.editor

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroidSize
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateRotation
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.ui.res.painterResource
import com.clypra.mobile.prototype.ui.ClypraIcons
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.clypra.mobile.prototype.model.Clip
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Live magnetic snap & safe-zone state emitted during an active canvas gesture.
 * Ported from desktop `nativeEditorOverlay.ts` (`resolveSnapGuidePositions`).
 */
data class LiveElementTransform(
    val offsetX: Float,
    val offsetY: Float,
    val scale: Float,
    val rotationDeg: Float
)

internal data class CanvasSnapGuides(
    val isDragging: Boolean = false,
    val snappedX: Boolean = false,
    val snappedY: Boolean = false,
    /** Normalized canvas X guide line (`0f` = left edge, `0.5f` = center, `1f` = right edge). */
    val snapGuideX: Float? = null,
    /** Normalized canvas Y guide line (`0f` = top edge, `0.5f` = center, `1f` = bottom edge). */
    val snapGuideY: Float? = null,
    val angleDegrees: Float? = null,
    val hudLabel: String? = null
)

private val SNAP_ANGLES = floatArrayOf(0f, 45f, -45f, 90f, -90f, 180f, -180f)
private const val SNAP_THRESHOLD = 0.024f
private val SNAP_AXIS_TARGETS = floatArrayOf(0f, 0.5f, 1f)
/** Matches desktop `calculator.ts` (`handleMove`): allow full off-canvas positioning with a ±4× guardrail. */
internal const val MAX_CANVAS_OFFSET = 4.0f

private data class SnapOffsetResult(
    val x: Float,
    val y: Float,
    val guideX: Float?,
    val guideY: Float?
)

/**
 * Ported from desktop `nativeSnap.ts` (`snapAxis`): snaps element's start edge, center,
 * and end edge against canvas left/center/right (or top/middle/bottom) for full edge & corner snapping.
 */
private fun snapAxisNorm(centerOffset: Float, halfExtent: Float): Pair<Float, Float?> {
    val pos = centerOffset + 0.5f
    val candidates = arrayOf(
        (pos - halfExtent) to halfExtent,   // start edge (left / top)
        pos to 0f,                           // center
        (pos + halfExtent) to -halfExtent    // end edge (right / bottom)
    )
    var bestDist = SNAP_THRESHOLD + 0.0001f
    var bestCenter: Float? = null
    var bestGuide: Float? = null
    for ((srcVal, shift) in candidates) {
        for (target in SNAP_AXIS_TARGETS) {
            val d = abs(srcVal - target)
            if (d <= SNAP_THRESHOLD && d < bestDist) {
                bestDist = d
                bestCenter = (target + shift) - 0.5f
                bestGuide = target
            }
        }
    }
    return (bestCenter ?: centerOffset) to bestGuide
}

private fun snapOffset(
    rawX: Float,
    rawY: Float,
    halfWDp: Float,
    halfHDp: Float,
    scale: Float,
    rotationDeg: Float,
    canvasWDp: Float,
    canvasHDp: Float
): SnapOffsetResult {
    val cx = if (rawX.isFinite()) rawX.coerceIn(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) else 0f
    val cy = if (rawY.isFinite()) rawY.coerceIn(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) else 0f
    val hw = (halfWDp * scale) / canvasWDp.coerceAtLeast(1f)
    val hh = (halfHDp * scale) / canvasHDp.coerceAtLeast(1f)
    val rad = abs(rotationDeg * (PI.toFloat() / 180f))
    val c = cos(rad)
    val s = sin(rad)
    val aabbW = hw * c + hh * s
    val aabbH = hw * s + hh * c
    val (sx, gx) = snapAxisNorm(cx, aabbW)
    val (sy, gy) = snapAxisNorm(cy, aabbH)
    return SnapOffsetResult(sx, sy, gx, gy)
}

private fun snapAngle(deg: Float, currentlySnapped: Boolean = false): Pair<Float, Int?> {
    var w = deg % 360f
    if (w > 180f) w -= 360f
    if (w < -180f) w += 360f
    val threshold = if (currentlySnapped) 7.5f else 5.5f
    for (target in SNAP_ANGLES) {
        if (abs(w - target) < threshold) return target to target.toInt()
    }
    return w to null
}

private enum class CornerLockMode { UNDECIDED, RESIZE_ONLY, ROTATE_ONLY }

/**
 * Overlay drawn on the preview canvas only while an element is actively being
 * moved, resized, or rotated (dashed 86% safe margin, white center snap lines, angle pill).
 */
@Composable
internal fun CanvasSnapGuideOverlay(
    guides: CanvasSnapGuides,
    accent: Color
) {
    if (!guides.isDragging) return
    Box(modifier = Modifier.fillMaxSize().zIndex(80f)) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val safeW = size.width * 0.86f
            val safeH = size.height * 0.72f
            drawRect(
                color = Color.White.copy(alpha = 0.22f),
                topLeft = Offset((size.width - safeW) / 2f, size.height * 0.10f),
                size = Size(safeW, safeH),
                style = Stroke(
                    width = 1.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 8f))
                )
            )
            if (guides.snappedX) {
                val gx = guides.snapGuideX ?: 0.5f
                val isEdge = abs(gx - 0.5f) > 0.1f
                val px = (size.width * gx).coerceIn(1.dp.toPx(), size.width - 1.dp.toPx())
                drawLine(
                    color = if (isEdge) accent else Color.White,
                    start = Offset(px, 0f),
                    end = Offset(px, size.height),
                    strokeWidth = (if (isEdge) 1.5f else 1f).dp.toPx()
                )
            }
            if (guides.snappedY) {
                val gy = guides.snapGuideY ?: 0.5f
                val isEdge = abs(gy - 0.5f) > 0.1f
                val py = (size.height * gy).coerceIn(1.dp.toPx(), size.height - 1.dp.toPx())
                drawLine(
                    color = if (isEdge) accent else Color.White,
                    start = Offset(0f, py),
                    end = Offset(size.width, py),
                    strokeWidth = (if (isEdge) 1.5f else 1f).dp.toPx()
                )
            }
            // Corner snap indicator dot when locked flush to both an X edge and a Y edge
            val gx = guides.snapGuideX
            val gy = guides.snapGuideY
            if (guides.snappedX && guides.snappedY && gx != null && gy != null &&
                abs(gx - 0.5f) > 0.1f && abs(gy - 0.5f) > 0.1f
            ) {
                val cx = (size.width * gx).coerceIn(4.dp.toPx(), size.width - 4.dp.toPx())
                val cy = (size.height * gy).coerceIn(4.dp.toPx(), size.height - 4.dp.toPx())
                drawCircle(color = accent, radius = 4.dp.toPx(), center = Offset(cx, cy))
                drawCircle(color = Color.White, radius = 4.dp.toPx(), center = Offset(cx, cy), style = Stroke(width = 1.5.dp.toPx()))
            }
        }
        val pillText = guides.hudLabel ?: guides.angleDegrees?.let { "${it.roundToInt()}°" }
        pillText?.let { label ->
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 12.dp)
                    .shadow(4.dp, CircleShape)
                    .clip(CircleShape)
                    .background(Color.White)
                    .padding(horizontal = 9.dp, vertical = 3.dp)
            ) {
                Text(
                    label,
                    color = Color(0xFF08121A),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
    }
}

/**
 * Shared CapCut-style direct-manipulation transform gizmo anchored on zero-size corner vertices:
 * - TL (`✕`): delete/remove element
 * - BL (`⧉`): duplicate element
 * - TR (`✎`): edit text (shown for text/template elements only)
 * - BR (`⤢`): hold & drag to simultaneously RESIZE and ROTATE around center (with angle snap + haptic)
 * Plus 1-finger move, 2-finger pinch/rotate anywhere, and guaranteed `try/finally` guide cleanup.
 */
@Composable
internal fun BoxScope.CanvasTransformGizmo(
    clip: Clip,
    isSelected: Boolean,
    canvasWidthDp: Float,
    canvasHeightDp: Float,
    accent: Color,
    onSelect: () -> Unit,
    onEdit: (() -> Unit)? = null,
    onDelete: () -> Unit,
    onDuplicate: () -> Unit,
    onCommitTransform: (offsetX: Float, offsetY: Float, scale: Float, rotationDeg: Float) -> Unit,
    onGuidesChanged: (CanvasSnapGuides) -> Unit,
    isChromeOnly: Boolean = false,
    onLiveTransform: ((LiveElementTransform?) -> Unit)? = null,
    content: @Composable () -> Unit
) {
    val density = LocalDensity.current
    val haptic = LocalHapticFeedback.current
    val cW = canvasWidthDp.coerceAtLeast(120f)
    val cH = canvasHeightDp.coerceAtLeast(160f)

    // Key strictly on `clip.id` so `pointerInput(clip.id)` NEVER holds a stale orphaned
    // MutableFloatState after commit #1! External changes (Undo/Redo/Inspector) sync via LaunchedEffect.
    var liveX by remember(clip.id) { mutableFloatStateOf(clip.offsetX) }
    var liveY by remember(clip.id) { mutableFloatStateOf(clip.offsetY) }
    var liveScale by remember(clip.id) { mutableFloatStateOf(clip.scale) }
    var liveRot by remember(clip.id) { mutableFloatStateOf(clip.rotationDeg) }
    var isInteracting by remember(clip.id) { mutableStateOf(false) }

    LaunchedEffect(clip.id, clip.offsetX, clip.offsetY, clip.scale, clip.rotationDeg) {
        if (!isInteracting) {
            liveX = clip.offsetX
            liveY = clip.offsetY
            liveScale = clip.scale
            liveRot = clip.rotationDeg
        }
    }
    var boxHalfW by remember(clip.id) { mutableFloatStateOf(70f) }
    var boxHalfH by remember(clip.id) { mutableFloatStateOf(24f) }
    var lastSnapGuideX by remember(clip.id) { mutableStateOf<Float?>(null) }
    var lastSnapGuideY by remember(clip.id) { mutableStateOf<Float?>(null) }
    var lastSnapAngle by remember(clip.id) { mutableStateOf<Int?>(null) }
    var lastEmittedGuides by remember(clip.id) { mutableStateOf(CanvasSnapGuides()) }

    val currentIsSelected by rememberUpdatedState(isSelected)
    val currentOnSelect by rememberUpdatedState(onSelect)
    val currentOnEdit by rememberUpdatedState(onEdit)
    val currentOnCommit by rememberUpdatedState(onCommitTransform)
    val currentOnGuides by rememberUpdatedState(onGuidesChanged)
    val currentOnLive by rememberUpdatedState(onLiveTransform)

    LaunchedEffect(clip.id, liveX, liveY, liveScale, liveRot, isInteracting) {
        if (isInteracting) {
            currentOnLive?.invoke(LiveElementTransform(liveX, liveY, liveScale, liveRot))
        } else {
            currentOnLive?.invoke(null)
        }
    }

    DisposableEffect(clip.id) {
        onDispose {
            isInteracting = false
            currentOnLive?.invoke(null)
            currentOnGuides(CanvasSnapGuides())
        }
    }

    fun emitGuidesIfChanged(next: CanvasSnapGuides) {
        if (next != lastEmittedGuides) {
            lastEmittedGuides = next
            currentOnGuides(next)
        }
    }

    Box(
        modifier = Modifier
            .align(Alignment.Center)
            .zIndex(if (isSelected) 40f else 10f)
            .graphicsLayer {
                translationX = with(density) { (liveX * cW).dp.toPx() }
                translationY = with(density) { (liveY * cH).dp.toPx() }
                alpha = if (isChromeOnly) 1f else clip.opacity
                rotationZ = liveRot
                scaleX = liveScale
                scaleY = liveScale
            }
            .onSizeChanged { s ->
                if (s.width > 8) boxHalfW = with(density) { (s.width / 2f).toDp().value }
                if (s.height > 8) boxHalfH = with(density) { (s.height / 2f).toDp().value }
            }
            .then(
                if (isSelected) Modifier.border((1f / liveScale.coerceAtLeast(0.35f)).dp, Color.White.copy(alpha = 0.92f))
                else Modifier
            )
            // Single unified gesture loop handles tap, immediate 1-finger drag, AND 2-finger pinch/rotate
            // with zero modifier restarts or pointer starvation.
            .pointerInput(clip.id) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = true)
                    var moved = false
                    var totalMovePx = 0f
                    var rawX = liveX
                    var rawY = liveY
                    var rawRot = liveRot
                    isInteracting = true
                    try {
                        do {
                            val event = awaitPointerEvent()
                            val activeDown = event.changes.firstOrNull { it.id == down.id }
                            if (activeDown != null && activeDown.isConsumed && !moved) break
                            val zoom = event.calculateZoom()
                            val rot = event.calculateRotation()
                            val pan = event.calculatePan()
                            val centroid = event.calculateCentroidSize(useCurrent = false)
                            val changed = event.changes.any { it.positionChanged() }
                            if (changed) {
                                totalMovePx += hypot(pan.x, pan.y)
                                val isPinchOrTwist = event.changes.count { it.pressed } >= 2 && (abs(zoom - 1f) > 0.004f || abs(rot) > 0.25f)
                                if (moved || totalMovePx > 2f || isPinchOrTwist) {
                                    if (!moved) {
                                        moved = true
                                        if (!currentIsSelected) currentOnSelect()
                                    }
                                    val panXLocal = with(density) { pan.x.toDp().value }
                                    val panYLocal = with(density) { pan.y.toDp().value }
                                    val rad = liveRot * (PI.toFloat() / 180f)
                                    val cR = cos(rad)
                                    val sR = sin(rad)
                                    val panXDp = (panXLocal * cR - panYLocal * sR) * liveScale
                                    val panYDp = (panXLocal * sR + panYLocal * cR) * liveScale
                                    rawX = (rawX + panXDp / cW).coerceIn(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET)
                                    rawY = (rawY + panYDp / cH).coerceIn(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET)
                                    val s = snapOffset(
                                        rawX = rawX,
                                        rawY = rawY,
                                        halfWDp = boxHalfW,
                                        halfHDp = boxHalfH,
                                        scale = liveScale,
                                        rotationDeg = liveRot,
                                        canvasWDp = cW,
                                        canvasHDp = cH
                                    )
                                    liveX = s.x
                                    liveY = s.y
                                    if (centroid > 0f && abs(zoom - 1f) > 0.002f) {
                                        liveScale = (liveScale * zoom).coerceIn(0.35f, 2.8f)
                                    }
                                    val isRotating = event.changes.count { it.pressed } >= 2 && abs(rot) > 0.25f
                                    if (isRotating) {
                                        rawRot += rot
                                        val (sa, snapDeg) = snapAngle(rawRot, currentlySnapped = lastSnapAngle != null)
                                        liveRot = sa
                                        if (snapDeg != null && snapDeg != lastSnapAngle) {
                                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        }
                                        lastSnapAngle = snapDeg
                                    }
                                    if ((s.guideX != null && s.guideX != lastSnapGuideX) ||
                                        (s.guideY != null && s.guideY != lastSnapGuideY)
                                    ) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    }
                                    lastSnapGuideX = s.guideX
                                    lastSnapGuideY = s.guideY
                                    emitGuidesIfChanged(
                                        CanvasSnapGuides(
                                            isDragging = true,
                                            snappedX = s.guideX != null,
                                            snappedY = s.guideY != null,
                                            snapGuideX = s.guideX,
                                            snapGuideY = s.guideY,
                                            angleDegrees = if (isRotating) liveRot else null
                                        )
                                    )
                                    event.changes.forEach { if (it.positionChanged()) it.consume() }
                                }
                            }
                        } while (event.changes.any { it.pressed })
                        if (!moved) {
                            val edit = currentOnEdit
                            if (currentIsSelected && edit != null) edit() else currentOnSelect()
                        }
                    } finally {
                        isInteracting = false
                        emitGuidesIfChanged(CanvasSnapGuides())
                        lastSnapGuideX = null
                        lastSnapGuideY = null
                        lastSnapAngle = null
                        if (moved) {
                            currentOnCommit(liveX, liveY, liveScale, liveRot)
                        }
                    }
                }
            }
    ) {
        val invScale = 1f / liveScale.coerceAtLeast(0.35f)
        Box(
            modifier = (if (isSelected) Modifier.padding((5f * invScale).dp) else Modifier)
                .graphicsLayer { alpha = if (isChromeOnly) 0f else 1f }
        ) {
            content()
        }

        if (isSelected) {
            // TL: Delete / Remove (counter-scaled so physical glass size stays crisp 20dp at ALL zooms!)
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .size(0.dp)
                    .wrapContentSize(unbounded = true, align = Alignment.Center)
                    .graphicsLayer { scaleX = invScale; scaleY = invScale }
            ) {
                VertexBadge(iconRes = ClypraIcons.Close, contentDesc = "Delete") { onDelete() }
            }

            // TR: Edit text (only when element supports editing)
            if (onEdit != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .size(0.dp)
                        .wrapContentSize(unbounded = true, align = Alignment.Center)
                        .graphicsLayer { scaleX = invScale; scaleY = invScale }
                ) {
                    VertexBadge(iconRes = ClypraIcons.Edit, contentDesc = "Edit text") { onEdit() }
                }
            }

            // BL: Duplicate
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .size(0.dp)
                    .wrapContentSize(unbounded = true, align = Alignment.Center)
                    .graphicsLayer { scaleX = invScale; scaleY = invScale }
            ) {
                VertexBadge(iconRes = ClypraIcons.Duplicate, contentDesc = "Duplicate") { onDuplicate() }
            }

            // BR: Intent-locked Resize OR Rotate handle in UNROTATED canvas space.
            // Uses PointerEventPass.Initial + immediate DOWN consumption so the parent move/tap
            // loop can NEVER race with or steal the handle across repeated resizes/zooms!
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .size(0.dp)
                    .wrapContentSize(unbounded = true, align = Alignment.Center)
                    .graphicsLayer { scaleX = invScale; scaleY = invScale }
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .pointerInput(clip.id) {
                            awaitEachGesture {
                                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                                down.consume()
                                val pointerId = down.id
                                val baseX = boxHalfW.coerceAtLeast(24f)
                                val baseY = boxHalfH.coerceAtLeast(24f)
                                val startScale = liveScale
                                val startRot = liveRot
                                val sRad = startRot * (PI.toFloat() / 180f)
                                val sCos = cos(sRad)
                                val sSin = sin(sRad)
                                // Initial center -> BR vector in UNROTATED canvas space
                                val startX = (baseX * sCos - baseY * sSin) * startScale
                                val startY = (baseX * sSin + baseY * sCos) * startScale
                                val startDist = hypot(startX, startY).coerceAtLeast(20f)
                                val ux = startX / startDist
                                val uy = startY / startDist
                                val tx = -uy
                                val ty = ux
                                val startAng = atan2(startY, startX) * (180f / PI.toFloat())

                                var accX = 0f
                                var accY = 0f
                                var mode = CornerLockMode.UNDECIDED
                                var changed = false
                                isInteracting = true

                                try {
                                    while (true) {
                                        val event = awaitPointerEvent(pass = PointerEventPass.Initial)
                                        val c = event.changes.firstOrNull { it.id == pointerId } ?: break
                                        if (!c.pressed) {
                                            c.consume()
                                            break
                                        }
                                        if (c.positionChanged()) {
                                            val dxLocal = with(density) { (c.position.x - c.previousPosition.x).toDp().value }
                                            val dyLocal = with(density) { (c.position.y - c.previousPosition.y).toDp().value }
                                            // `BR` box is counter-scaled by `invScale`, so local delta is already 1:1 physical screen scale!
                                            val curRad = liveRot * (PI.toFloat() / 180f)
                                            val cR = cos(curRad)
                                            val sR = sin(curRad)
                                            val dxCanvas = dxLocal * cR - dyLocal * sR
                                            val dyCanvas = dxLocal * sR + dyLocal * cR
                                            accX += dxCanvas
                                            accY += dyCanvas
                                            changed = true

                                            val moveDist = hypot(accX, accY)
                                            if (mode == CornerLockMode.UNDECIDED && moveDist >= 8f) {
                                                val radComp = abs(accX * ux + accY * uy)
                                                val tanComp = abs(accX * tx + accY * ty)
                                                mode = if (tanComp > radComp * 1.15f) CornerLockMode.ROTATE_ONLY else CornerLockMode.RESIZE_ONLY
                                            }

                                            val curX = startX + accX
                                            val curY = startY + accY
                                            when (mode) {
                                                CornerLockMode.RESIZE_ONLY -> {
                                                    val curDist = hypot(curX, curY).coerceAtLeast(14f)
                                                    liveScale = (startScale * (curDist / startDist)).coerceIn(0.35f, 2.8f)
                                                    liveRot = startRot
                                                    val pct = (liveScale * 100f).roundToInt()
                                                    emitGuidesIfChanged(CanvasSnapGuides(isDragging = true, hudLabel = "$pct%"))
                                                }
                                                CornerLockMode.ROTATE_ONLY -> {
                                                    liveScale = startScale
                                                    val curAng = atan2(curY, curX) * (180f / PI.toFloat())
                                                    var delta = curAng - startAng
                                                    if (delta > 180f) delta -= 360f
                                                    if (delta < -180f) delta += 360f
                                                    val (sa, snapDeg) = snapAngle(startRot + delta, currentlySnapped = lastSnapAngle != null)
                                                    liveRot = sa
                                                    if (snapDeg != null && snapDeg != lastSnapAngle) {
                                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                                    }
                                                    lastSnapAngle = snapDeg
                                                    emitGuidesIfChanged(CanvasSnapGuides(isDragging = true, angleDegrees = sa, hudLabel = "${sa.roundToInt()}°"))
                                                }
                                                CornerLockMode.UNDECIDED -> {
                                                    emitGuidesIfChanged(CanvasSnapGuides(isDragging = true))
                                                }
                                            }
                                            c.consume()
                                        }
                                    }
                                } finally {
                                    isInteracting = false
                                    emitGuidesIfChanged(CanvasSnapGuides())
                                    lastSnapAngle = null
                                    if (changed) {
                                        currentOnCommit(liveX, liveY, liveScale, liveRot)
                                    }
                                }
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Box(
                        modifier = Modifier
                            .size(20.dp)
                            .shadow(2.5.dp, CircleShape)
                            .clip(CircleShape)
                            .background(Color.White)
                            .border(0.75.dp, Color.Black.copy(alpha = 0.22f), CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            painter = painterResource(ClypraIcons.Fullscreen),
                            contentDescription = "Resize or rotate",
                            tint = Color(0xFF0B0E12),
                            modifier = Modifier.size(10.5.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun VertexBadge(
    @androidx.annotation.DrawableRes iconRes: Int,
    contentDesc: String,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .size(36.dp)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .size(20.dp)
                .shadow(2.5.dp, CircleShape)
                .clip(CircleShape)
                .background(Color.White)
                .border(0.75.dp, Color.Black.copy(alpha = 0.22f), CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                painter = painterResource(iconRes),
                contentDescription = contentDesc,
                tint = Color(0xFF0B0E12),
                modifier = Modifier.size(10.dp)
            )
        }
    }
}
