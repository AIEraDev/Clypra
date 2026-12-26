package com.clypra.mobile.prototype.ui.editor

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.RotateRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.clypra.mobile.prototype.model.Clip
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Live magnetic snap & safe-zone state emitted during an active canvas gesture.
 * Ported conceptually from desktop `nativeEditorOverlay.ts` (`resolveSnapGuidePositions`).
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
 * moved, resized, or rotated (86% safe margin, center X/Y laser lines, angle pill).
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
                    color = accent,
                    start = Offset(size.width / 2f, 0f),
                    end = Offset(size.width / 2f, size.height),
                    strokeWidth = 1.5.dp.toPx()
                )
            }
            if (guides.snappedY) {
                drawLine(
                    color = accent,
                    start = Offset(0f, size.height / 2f),
                    end = Offset(size.width, size.height / 2f),
                    strokeWidth = 1.5.dp.toPx()
                )
            }
        }
        guides.angleDegrees?.let { deg ->
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 12.dp)
                    .clip(CircleShape)
                    .background(accent)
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
 * Shared direct-manipulation transform gizmo for Text, Templates, Stickers & PIP overlays.
 * Supports 1-finger move, 2-finger pinch + rotate, corner resize (⤢), rotate (↻),
 * delete (✕), duplicate (⧉), magnetic center/angle snapping, and undo coalescing.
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
            .then(
                if (isSelected) Modifier
                    .border(1.5.dp, accent, RoundedCornerShape(8.dp))
                    .padding(4.dp)
                else Modifier
            )
            .pointerInput(clip.id, isSelected) {
                detectTapGestures {
                    if (isSelected && onEdit != null) onEdit() else onSelect()
                }
            }
            .pointerInput(clip.id) {
                detectTransformGestures { _, pan, zoom, rotation ->
                    if (!isSelected) onSelect()
                    val panXDp = with(density) { pan.x.toDp().value }
                    val panYDp = with(density) { pan.y.toDp().value }
                    val (sx, sy, flags) = snapOffset(liveX + panXDp / cW, liveY + panYDp / cH)
                    liveX = sx
                    liveY = sy
                    liveScale = (liveScale * zoom).coerceIn(0.35f, 2.8f)
                    val (sa, snapDeg) = snapAngle(liveRot + rotation)
                    liveRot = sa
                    if ((flags.first && !lastSnapX) || (flags.second && !lastSnapY) || (snapDeg != null && snapDeg != lastSnapAngle)) {
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    }
                    lastSnapX = flags.first
                    lastSnapY = flags.second
                    lastSnapAngle = snapDeg
                    onGuidesChanged(
                        CanvasSnapGuides(
                            isDragging = true,
                            snappedX = flags.first,
                            snappedY = flags.second,
                            angleDegrees = if (abs(rotation) > 0.2f) sa else null
                        )
                    )
                    onCommitTransform(liveX, liveY, liveScale, liveRot)
                }
            }
    ) {
        content()

        if (isSelected) {
            // Top-left: Delete
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .offset(x = (-16).dp, y = (-16).dp)
                    .size(34.dp)
                    .clickable { onDelete() },
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = Modifier
                        .size(21.dp)
                        .shadow(3.dp, CircleShape)
                        .clip(CircleShape)
                        .background(Color(0xFF0F172A))
                        .border(1.dp, Color.White.copy(alpha = 0.65f), CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.Close, contentDescription = "Delete", tint = Color.White, modifier = Modifier.size(11.dp))
                }
            }

            // Bottom-left: Duplicate
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .offset(x = (-16).dp, y = 16.dp)
                    .size(34.dp)
                    .clickable { onDuplicate() },
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = Modifier
                        .size(21.dp)
                        .shadow(3.dp, CircleShape)
                        .clip(CircleShape)
                        .background(Color(0xFF0F172A))
                        .border(1.dp, Color.White.copy(alpha = 0.65f), CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.ContentCopy, contentDescription = "Duplicate", tint = Color.White, modifier = Modifier.size(10.dp))
                }
            }

            // Top-right: Rotate handle
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = 16.dp, y = (-16).dp)
                    .size(36.dp)
                    .pointerInput(clip.id) {
                        detectDragGestures(
                            onDragEnd = {
                                onGuidesChanged(CanvasSnapGuides())
                                lastSnapAngle = null
                                onCommitTransform(liveX, liveY, liveScale, liveRot)
                            },
                            onDragCancel = { onGuidesChanged(CanvasSnapGuides()) }
                        ) { change, drag ->
                            change.consume()
                            val dx = with(density) { drag.x.toDp().value }
                            val dy = with(density) { drag.y.toDp().value }
                            val (sa, snapDeg) = snapAngle(liveRot + dx * 0.9f - dy * 0.45f)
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
                        .size(22.dp)
                        .shadow(3.dp, CircleShape)
                        .clip(CircleShape)
                        .background(Color(0xFF0F172A))
                        .border(1.25.dp, accent, CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.AutoMirrored.Rounded.RotateRight, contentDescription = "Rotate", tint = accent, modifier = Modifier.size(12.dp))
                }
            }

            // Bottom-right: Scale / resize handle
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .offset(x = 16.dp, y = 16.dp)
                    .size(36.dp)
                    .pointerInput(clip.id) {
                        detectDragGestures(
                            onDragEnd = {
                                onGuidesChanged(CanvasSnapGuides())
                                onCommitTransform(liveX, liveY, liveScale, liveRot)
                            },
                            onDragCancel = { onGuidesChanged(CanvasSnapGuides()) }
                        ) { change, drag ->
                            change.consume()
                            val dx = with(density) { drag.x.toDp().value }
                            val dy = with(density) { drag.y.toDp().value }
                            val delta = (dx + dy) * 0.0085f
                            liveScale = (liveScale * (1f + delta)).coerceIn(0.35f, 2.8f)
                            onGuidesChanged(CanvasSnapGuides(isDragging = true))
                        }
                    },
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = Modifier
                        .size(22.dp)
                        .shadow(3.dp, CircleShape)
                        .clip(CircleShape)
                        .background(accent),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.OpenInFull, contentDescription = "Resize", tint = Color(0xFF08121A), modifier = Modifier.size(11.dp))
                }
            }
        }
    }
}
