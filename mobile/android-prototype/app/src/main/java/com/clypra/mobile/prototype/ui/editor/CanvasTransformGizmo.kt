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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
internal data class CanvasSnapGuides(
    val isDragging: Boolean = false,
    val snappedX: Boolean = false,
    val snappedY: Boolean = false,
    val angleDegrees: Float? = null,
    val hudLabel: String? = null
)

private val SNAP_ANGLES = floatArrayOf(0f, 45f, -45f, 90f, -90f, 180f, -180f)
private const val SNAP_CENTER_THRESHOLD = 0.020f
/** Matches desktop `calculator.ts` (`handleMove`): allow full off-canvas positioning with a ±4× guardrail. */
internal const val MAX_CANVAS_OFFSET = 4.0f

private fun snapOffset(rawX: Float, rawY: Float): Triple<Float, Float, Pair<Boolean, Boolean>> {
    val cx = if (rawX.isFinite()) rawX.coerceIn(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) else 0f
    val cy = if (rawY.isFinite()) rawY.coerceIn(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) else 0f
    val sx = abs(cx) < SNAP_CENTER_THRESHOLD
    val sy = abs(cy) < SNAP_CENTER_THRESHOLD
    return Triple(if (sx) 0f else cx, if (sy) 0f else cy, sx to sy)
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
                drawLine(
                    color = Color.White,
                    start = Offset(size.width / 2f, 0f),
                    end = Offset(size.width / 2f, size.height),
                    strokeWidth = 1.dp.toPx()
                )
            }
            if (guides.snappedY) {
                drawLine(
                    color = Color.White,
                    start = Offset(0f, size.height / 2f),
                    end = Offset(size.width, size.height / 2f),
                    strokeWidth = 1.dp.toPx()
                )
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
    var lastSnapX by remember(clip.id) { mutableStateOf(false) }
    var lastSnapY by remember(clip.id) { mutableStateOf(false) }
    var lastSnapAngle by remember(clip.id) { mutableStateOf<Int?>(null) }
    var lastEmittedGuides by remember(clip.id) { mutableStateOf(CanvasSnapGuides()) }

    val currentIsSelected by rememberUpdatedState(isSelected)
    val currentOnSelect by rememberUpdatedState(onSelect)
    val currentOnEdit by rememberUpdatedState(onEdit)
    val currentOnCommit by rememberUpdatedState(onCommitTransform)
    val currentOnGuides by rememberUpdatedState(onGuidesChanged)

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
                alpha = clip.opacity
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
                    awaitFirstDown(requireUnconsumed = false)
                    var moved = false
                    var totalMovePx = 0f
                    var rawX = liveX
                    var rawY = liveY
                    var rawRot = liveRot
                    isInteracting = true
                    try {
                        do {
                            val event = awaitPointerEvent()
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
                                    val (sx, sy, flags) = snapOffset(rawX, rawY)
                                    liveX = sx
                                    liveY = sy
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
                                    if ((flags.first && !lastSnapX) || (flags.second && !lastSnapY)) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    }
                                    lastSnapX = flags.first
                                    lastSnapY = flags.second
                                    emitGuidesIfChanged(
                                        CanvasSnapGuides(
                                            isDragging = true,
                                            snappedX = flags.first,
                                            snappedY = flags.second,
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
                        lastSnapX = false
                        lastSnapY = false
                        lastSnapAngle = null
                        if (moved) {
                            currentOnCommit(liveX, liveY, liveScale, liveRot)
                        }
                    }
                }
            }
    ) {
        val invScale = 1f / liveScale.coerceAtLeast(0.35f)
        Box(modifier = if (isSelected) Modifier.padding((5f * invScale).dp) else Modifier) {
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
                VertexBadge(icon = Icons.Rounded.Close, contentDesc = "Delete") { onDelete() }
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
                    VertexBadge(icon = Icons.Rounded.Edit, contentDesc = "Edit text") { onEdit() }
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
                VertexBadge(icon = Icons.Rounded.ContentCopy, contentDesc = "Duplicate") { onDuplicate() }
            }

            // BR: Intent-locked Resize OR Rotate handle in UNROTATED canvas space
            // (counter-scaled so badge & 36dp hit target stay constant at ANY scale!)
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .size(0.dp)
                    .wrapContentSize(unbounded = true, align = Alignment.Center)
                    .graphicsLayer { scaleX = invScale; scaleY = invScale }
            ) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .pointerInput(clip.id) {
                            awaitEachGesture {
                                awaitFirstDown(requireUnconsumed = true)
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
                                    do {
                                        val event = awaitPointerEvent()
                                        val c = event.changes.firstOrNull() ?: continue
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
                                    } while (event.changes.any { it.pressed })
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
                            imageVector = Icons.Rounded.OpenInFull,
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
    icon: androidx.compose.ui.graphics.vector.ImageVector,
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
                imageVector = icon,
                contentDescription = contentDesc,
                tint = Color(0xFF0B0E12),
                modifier = Modifier.size(10.dp)
            )
        }
    }
}
