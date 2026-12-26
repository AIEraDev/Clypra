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
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.clypra.mobile.prototype.model.Clip
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Live magnetic snap & safe-zone state emitted during an active canvas gesture.
 * Ported from desktop `nativeEditorOverlay.ts` (`resolveSnapGuidePositions`).
 */
internal data class CanvasSnapGuides(
    val isDragging: Boolean = false,
    val snappedX: Boolean = false,
    val snappedY: Boolean = false,
    val angleDegrees: Float? = null
)

private val SNAP_ANGLES = floatArrayOf(0f, 45f, -45f, 90f, -90f, 180f, -180f)
private const val SNAP_CENTER_THRESHOLD = 0.038f

private fun snapOffset(rawX: Float, rawY: Float): Triple<Float, Float, Pair<Boolean, Boolean>> {
    val cx = rawX.coerceIn(-0.48f, 0.48f)
    val cy = rawY.coerceIn(-0.48f, 0.48f)
    val sx = abs(cx) < SNAP_CENTER_THRESHOLD
    val sy = abs(cy) < SNAP_CENTER_THRESHOLD
    return Triple(if (sx) 0f else cx, if (sy) 0f else cy, sx to sy)
}

private fun snapAngle(deg: Float): Pair<Float, Int?> {
    var w = deg % 360f
    if (w > 180f) w -= 360f
    if (w < -180f) w += 360f
    for (target in SNAP_ANGLES) {
        if (abs(w - target) < 5f) return target to target.toInt()
    }
    return w to null
}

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
        guides.angleDegrees?.let { deg ->
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 12.dp)
                    .shadow(4.dp, CircleShape)
                    .clip(CircleShape)
                    .background(Color.White)
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(
                    "${deg.roundToInt()}°",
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

    var liveX by remember(clip.id, clip.offsetX) { mutableFloatStateOf(clip.offsetX) }
    var liveY by remember(clip.id, clip.offsetY) { mutableFloatStateOf(clip.offsetY) }
    var liveScale by remember(clip.id, clip.scale) { mutableFloatStateOf(clip.scale) }
    var liveRot by remember(clip.id, clip.rotationDeg) { mutableFloatStateOf(clip.rotationDeg) }
    var boxHalfW by remember(clip.id) { mutableFloatStateOf(70f) }
    var boxHalfH by remember(clip.id) { mutableFloatStateOf(24f) }
    var lastSnapX by remember(clip.id) { mutableStateOf(false) }
    var lastSnapY by remember(clip.id) { mutableStateOf(false) }
    var lastSnapAngle by remember(clip.id) { mutableStateOf<Int?>(null) }

    Box(
        modifier = Modifier
            .align(Alignment.Center)
            .zIndex(if (isSelected) 40f else 10f)
            .offset {
                IntOffset(
                    with(density) { (liveX * cW).dp.toPx() }.roundToInt(),
                    with(density) { (liveY * cH).dp.toPx() }.roundToInt()
                )
            }
            .graphicsLayer {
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
                if (isSelected) Modifier.border(1.dp, Color.White.copy(alpha = 0.92f))
                else Modifier
            )
            .pointerInput(clip.id, isSelected) {
                detectTapGestures {
                    if (isSelected && onEdit != null) onEdit() else onSelect()
                }
            }
            .pointerInput(clip.id) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    var moved = false
                    try {
                        do {
                            val event = awaitPointerEvent()
                            val zoom = event.calculateZoom()
                            val rot = event.calculateRotation()
                            val pan = event.calculatePan()
                            val centroid = event.calculateCentroidSize(useCurrent = false)
                            val changed = event.changes.any { it.positionChanged() }
                            if (changed && (abs(pan.x) > 0.5f || abs(pan.y) > 0.5f || abs(zoom - 1f) > 0.005f || abs(rot) > 0.2f)) {
                                if (!moved) {
                                    moved = true
                                    if (!isSelected) onSelect()
                                }
                                val panXDp = with(density) { pan.x.toDp().value }
                                val panYDp = with(density) { pan.y.toDp().value }
                                val (sx, sy, flags) = snapOffset(liveX + panXDp / cW, liveY + panYDp / cH)
                                liveX = sx
                                liveY = sy
                                if (centroid > 0f && abs(zoom - 1f) > 0.002f) {
                                    liveScale = (liveScale * zoom).coerceIn(0.35f, 2.8f)
                                }
                                val isRotating = event.changes.count { it.pressed } >= 2 && abs(rot) > 0.2f
                                if (isRotating) {
                                    val (sa, snapDeg) = snapAngle(liveRot + rot)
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
                                onGuidesChanged(
                                    CanvasSnapGuides(
                                        isDragging = true,
                                        snappedX = flags.first,
                                        snappedY = flags.second,
                                        angleDegrees = if (isRotating) liveRot else null
                                    )
                                )
                                event.changes.forEach { if (it.positionChanged()) it.consume() }
                            }
                        } while (event.changes.any { it.pressed })
                    } finally {
                        onGuidesChanged(CanvasSnapGuides())
                        lastSnapX = false
                        lastSnapY = false
                        lastSnapAngle = null
                        if (moved) {
                            onCommitTransform(liveX, liveY, liveScale, liveRot)
                        }
                    }
                }
            }
    ) {
        Box(modifier = if (isSelected) Modifier.padding(6.dp) else Modifier) {
            content()
        }

        if (isSelected) {
            // TL: Delete / Remove
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .size(0.dp)
                    .wrapContentSize(unbounded = true, align = Alignment.Center)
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
            ) {
                VertexBadge(icon = Icons.Rounded.ContentCopy, contentDesc = "Duplicate") { onDuplicate() }
            }

            // BR: Combined Resize + Rotate handle (CapCut pattern)
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .size(0.dp)
                    .wrapContentSize(unbounded = true, align = Alignment.Center)
            ) {
                var startX = 0f
                var startY = 0f
                var startScale = 1f
                var startRot = 0f
                var curX = 0f
                var curY = 0f
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .pointerInput(clip.id) {
                            detectDragGestures(
                                onDragStart = {
                                    startX = boxHalfW.coerceAtLeast(24f)
                                    startY = boxHalfH.coerceAtLeast(24f)
                                    curX = startX
                                    curY = startY
                                    startScale = liveScale
                                    startRot = liveRot
                                },
                                onDragEnd = {
                                    onGuidesChanged(CanvasSnapGuides())
                                    lastSnapAngle = null
                                    onCommitTransform(liveX, liveY, liveScale, liveRot)
                                },
                                onDragCancel = {
                                    onGuidesChanged(CanvasSnapGuides())
                                    lastSnapAngle = null
                                }
                            ) { change, drag ->
                                change.consume()
                                val dx = with(density) { drag.x.toDp().value }
                                val dy = with(density) { drag.y.toDp().value }
                                curX += dx
                                curY += dy
                                val startDist = hypot(startX, startY).coerceAtLeast(18f)
                                val curDist = hypot(curX, curY).coerceAtLeast(12f)
                                liveScale = (startScale * (curDist / startDist)).coerceIn(0.35f, 2.8f)

                                val startAng = atan2(startY, startX) * (180f / PI.toFloat())
                                val curAng = atan2(curY, curX) * (180f / PI.toFloat())
                                var delta = curAng - startAng
                                if (delta > 180f) delta -= 360f
                                if (delta < -180f) delta += 360f
                                val (sa, snapDeg) = snapAngle(startRot + delta)
                                liveRot = sa
                                if (snapDeg != null && snapDeg != lastSnapAngle) {
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                }
                                lastSnapAngle = snapDeg
                                onGuidesChanged(CanvasSnapGuides(isDragging = true, snappedX = false, snappedY = false, angleDegrees = sa))
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Box(
                        modifier = Modifier
                            .size(24.dp)
                            .shadow(3.dp, CircleShape)
                            .clip(CircleShape)
                            .background(Color.White)
                            .border(0.75.dp, Color.Black.copy(alpha = 0.22f), CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.OpenInFull,
                            contentDescription = "Resize and rotate",
                            tint = Color(0xFF0B0E12),
                            modifier = Modifier.size(12.dp)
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
                .size(22.dp)
                .shadow(3.dp, CircleShape)
                .clip(CircleShape)
                .background(Color.White)
                .border(0.75.dp, Color.Black.copy(alpha = 0.22f), CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = icon,
                contentDescription = contentDesc,
                tint = Color(0xFF0B0E12),
                modifier = Modifier.size(11.dp)
            )
        }
    }
}
