package com.clypra.mobile.prototype.ui

import android.os.Build
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.clypra.mobile.prototype.state.PrototypeStore
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.tan
import kotlin.random.Random

/**
 * All supported flagship light/dark theme transitions.
 * Set to RANDOM in development/testing or assign a specific style per production cohort.
 */
enum class ThemeTransitionStyle(
    val shortLabel: String,
    val displayName: String,
    val description: String
) {
    RANDOM(
        "Random",
        "Random (A/B Pool)",
        "Cycles randomly across all 5 transitions without repeating back-to-back."
    ),
    RADIAL_REVEAL(
        "Radial",
        "Radial Origin Reveal",
        "Telegram/Arc circle bursting out of the toggle button and retracting on return."
    ),
    PLAYHEAD_WIPE(
        "Playhead",
        "Playhead Curtain Wipe",
        "Clypra's signature 10° diagonal grade wipe with a glowing cyan playhead edge."
    ),
    LIQUID_ECLIPSE(
        "Eclipse",
        "Liquid Eclipse Iris",
        "Soft-feathered radial eclipse wavefront with a luminous cyan-white halo rim."
    ),
    HORIZON_SWEEP(
        "Horizon",
        "Horizon Sweep",
        "Twilight wave descending top-to-bottom for dark mode; dawn rising for light mode."
    ),
    LENS_DISSOLVE(
        "Lens",
        "Lens Focus Dissolve",
        "Restrained Apple-style scale + soft optical blur dissolve into the new theme."
    );

    companion object {
        val concreteStyles: List<ThemeTransitionStyle> = entries.filter { it != RANDOM }
    }
}

private val TransitionEasing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
private val ClypraCyan = Color(0xFF5AB8D4)

/**
 * Root wrapper that captures the outgoing theme as a GPU-native snapshot via
 * rememberGraphicsLayer(), flips the real theme instantly underneath, and animates
 * a touch-pass-through reveal mask over the snapshot at 60-120 fps.
 */
@Composable
fun ThemeTransitionHost(
    store: PrototypeStore,
    content: @Composable () -> Unit
) {
    val rootLayer = rememberGraphicsLayer()
    val haptic = LocalHapticFeedback.current
    var snapshot by remember { mutableStateOf<ImageBitmap?>(null) }
    var activeStyle by remember { mutableStateOf(ThemeTransitionStyle.RADIAL_REVEAL) }
    var activeToDark by remember { mutableStateOf(store.darkTheme) }
    var activeOrigin by remember { mutableStateOf(Offset.Unspecified) }
    val progress = remember { Animatable(0f) }

    LaunchedEffect(store.themeTransitionTrigger) {
        if (store.themeTransitionTrigger == 0) return@LaunchedEffect
        val targetDark = store.pendingDarkTheme ?: !store.darkTheme
        store.pendingDarkTheme = null
        if (targetDark == store.darkTheme) return@LaunchedEffect

        val resolvedStyle = if (store.themeTransitionStyle == ThemeTransitionStyle.RANDOM) {
            val candidates = ThemeTransitionStyle.concreteStyles.filter { it != store.lastPlayedThemeTransition }
            candidates[Random.nextInt(candidates.size)]
        } else {
            store.themeTransitionStyle
        }

        store.lastPlayedThemeTransition = resolvedStyle
        activeStyle = resolvedStyle
        activeToDark = targetDark
        activeOrigin = store.themeTransitionOrigin

        if (store.scenario.hapticsEnabled) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }

        // Respect Reduce Motion accessibility setting
        if (store.scenario.reduceMotion) {
            store.darkTheme = targetDark
            if (store.scenario.showFrameHud) {
                store.showToast("${resolvedStyle.displayName} (Reduced)")
            }
            return@LaunchedEffect
        }

        try {
            val captured = rootLayer.toImageBitmap()
            snapshot = captured
            progress.snapTo(0f)

            // Flip real theme underneath instantly (zero layout/color interpolation stutter)
            store.darkTheme = targetDark

            if (store.scenario.showFrameHud) {
                store.showToast("Theme: ${resolvedStyle.displayName}")
            }

            // Wait one frame so the new theme renders cleanly behind the snapshot
            withFrameNanos { }

            val durationMs = when (resolvedStyle) {
                ThemeTransitionStyle.RADIAL_REVEAL -> 480
                ThemeTransitionStyle.PLAYHEAD_WIPE -> 440
                ThemeTransitionStyle.LIQUID_ECLIPSE -> 540
                ThemeTransitionStyle.HORIZON_SWEEP -> 500
                ThemeTransitionStyle.LENS_DISSOLVE -> 380
                ThemeTransitionStyle.RANDOM -> 480
            }
            progress.animateTo(
                targetValue = 1f,
                animationSpec = tween(durationMillis = durationMs, easing = TransitionEasing)
            )
        } catch (ce: kotlinx.coroutines.CancellationException) {
            throw ce
        } catch (_: Exception) {
            // Safe fallback if graphics layer capture fails on any device GPU
            store.darkTheme = targetDark
        } finally {
            snapshot = null
            progress.snapTo(0f)
        }
    }

    Box(Modifier.fillMaxSize()) {
        // Real interactive UI layer (recorded continuously with zero CPU readback cost)
        Box(
            modifier = Modifier
                .fillMaxSize()
                .drawWithContent {
                    rootLayer.record {
                        this@drawWithContent.drawContent()
                    }
                    drawLayer(rootLayer)
                }
        ) {
            content()
        }

        // Touch-pass-through GPU snapshot transition overlay
        val activeBitmap = snapshot
        if (activeBitmap != null) {
            val p = progress.value
            if (activeStyle == ThemeTransitionStyle.LENS_DISSOLVE) {
                val blurDp = (14f * p).dp
                val scale = 1f - 0.055f * p
                val alpha = (1f - p).coerceIn(0f, 1f)
                Canvas(
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                            this.alpha = alpha
                        }
                        .then(
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && blurDp > 0.dp) {
                                Modifier.blur(blurDp)
                            } else {
                                Modifier
                            }
                        )
                ) {
                    drawImage(
                        image = activeBitmap,
                        dstSize = IntSize(size.width.toInt(), size.height.toInt())
                    )
                }
            } else {
                Canvas(
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
                ) {
                    val w = size.width
                    val h = size.height
                    val dst = IntSize(w.toInt(), h.toInt())
                    val origin = if (activeOrigin != Offset.Unspecified) {
                        activeOrigin
                    } else {
                        Offset(w * 0.90f, h * 0.06f)
                    }
                    val maxRadius = hypot(
                        max(origin.x, w - origin.x),
                        max(origin.y, h - origin.y)
                    ) * 1.06f

                    when (activeStyle) {
                        ThemeTransitionStyle.RADIAL_REVEAL -> {
                            if (activeToDark) {
                                // Dark mode bursts OUT of the toggle button
                                drawImage(image = activeBitmap, dstSize = dst)
                                drawCircle(
                                    color = Color.Black,
                                    radius = maxRadius * p,
                                    center = origin,
                                    blendMode = BlendMode.DstOut
                                )
                            } else {
                                // Dark snapshot shrinks BACK INTO the toggle button
                                val r = (maxRadius * (1f - p)).coerceAtLeast(0.5f)
                                val path = Path().apply {
                                    addOval(
                                        androidx.compose.ui.geometry.Rect(
                                            origin.x - r, origin.y - r,
                                            origin.x + r, origin.y + r
                                        )
                                    )
                                }
                                clipPath(path) {
                                    drawImage(image = activeBitmap, dstSize = dst)
                                }
                            }
                        }

                        ThemeTransitionStyle.LIQUID_ECLIPSE -> {
                            val feather = 68.dp.toPx()
                            val currentR = if (activeToDark) {
                                (maxRadius + feather) * p
                            } else {
                                (maxRadius + feather) * (1f - p)
                            }
                            if (activeToDark) {
                                drawImage(image = activeBitmap, dstSize = dst)
                                if (currentR > 1f) {
                                    val innerStop = ((currentR - feather) / currentR).coerceIn(0f, 0.98f)
                                    drawCircle(
                                        brush = Brush.radialGradient(
                                            0f to Color.Black,
                                            innerStop to Color.Black,
                                            1f to Color.Transparent,
                                            center = origin,
                                            radius = currentR
                                        ),
                                        radius = currentR,
                                        center = origin,
                                        blendMode = BlendMode.DstOut
                                    )
                                }
                            } else {
                                drawImage(image = activeBitmap, dstSize = dst)
                                val outerR = (maxRadius + feather).coerceAtLeast(2f)
                                val edge = (currentR - feather).coerceAtLeast(0f)
                                val stopSolid = (edge / outerR).coerceIn(0f, 0.97f)
                                val stopClear = (currentR / outerR).coerceIn(stopSolid + 0.01f, 0.99f)
                                if (currentR > 1f) {
                                    drawRect(
                                        brush = Brush.radialGradient(
                                            0f to Color.Transparent,
                                            stopSolid to Color.Transparent,
                                            stopClear to Color.Black,
                                            1f to Color.Black,
                                            center = origin,
                                            radius = outerR
                                        ),
                                        blendMode = BlendMode.DstOut
                                    )
                                } else {
                                    drawRect(color = Color.Black, blendMode = BlendMode.DstOut)
                                }
                            }
                            // Luminous cyan-white eclipse wavefront ring
                            val rimAlpha = ((1f - p) * 0.65f * if (p < 0.08f) p / 0.08f else 1f).coerceIn(0f, 0.65f)
                            if (currentR > 4f && rimAlpha > 0.01f) {
                                drawCircle(
                                    color = (if (activeToDark) ClypraCyan else Color.White).copy(alpha = rimAlpha),
                                    radius = currentR,
                                    center = origin,
                                    style = Stroke(width = 3.dp.toPx())
                                )
                            }
                        }

                        ThemeTransitionStyle.PLAYHEAD_WIPE -> {
                            drawImage(image = activeBitmap, dstSize = dst)
                            val slantDx = h * tan(Math.toRadians(10.0)).toFloat()
                            val totalSpan = w + slantDx
                            val leadX = if (activeToDark) {
                                -slantDx + totalSpan * p
                            } else {
                                w - totalSpan * p
                            }
                            val cutPath = Path().apply {
                                if (activeToDark) {
                                    moveTo(-slantDx - 20f, 0f)
                                    lineTo(leadX + slantDx, 0f)
                                    lineTo(leadX, h)
                                    lineTo(-slantDx - 20f, h)
                                    close()
                                } else {
                                    moveTo(leadX + slantDx, 0f)
                                    lineTo(w + slantDx + 20f, 0f)
                                    lineTo(w + slantDx + 20f, h)
                                    lineTo(leadX, h)
                                    close()
                                }
                            }
                            drawPath(cutPath, color = Color.Black, blendMode = BlendMode.DstOut)

                            // Signature Clypra glowing cyan playhead edge line
                            val startPt = Offset(leadX + slantDx, 0f)
                            val endPt = Offset(leadX, h)
                            val edgeAlpha = (if (p < 0.08f) p / 0.08f else if (p > 0.90f) (1f - p) / 0.10f else 1f).coerceIn(0f, 1f)
                            drawLine(
                                color = ClypraCyan.copy(alpha = 0.28f * edgeAlpha),
                                start = startPt,
                                end = endPt,
                                strokeWidth = 18.dp.toPx(),
                                cap = StrokeCap.Butt
                            )
                            drawLine(
                                color = ClypraCyan.copy(alpha = 0.95f * edgeAlpha),
                                start = startPt,
                                end = endPt,
                                strokeWidth = 2.dp.toPx(),
                                cap = StrokeCap.Butt
                            )
                        }

                        ThemeTransitionStyle.HORIZON_SWEEP -> {
                            if (h > 0f && p < 0.999f) {
                                drawImage(image = activeBitmap, dstSize = dst)
                                val feather = 110.dp.toPx()
                                if (activeToDark) {
                                    // Twilight descends top -> bottom
                                    val edgeY = (h + feather) * p
                                    val solidStop = ((edgeY - feather) / h).coerceIn(0f, 0.995f)
                                    val fadeStop = (edgeY / h).coerceIn(solidStop + 0.001f, 0.999f)
                                    drawRect(
                                        brush = Brush.verticalGradient(
                                            0f to Color.Black,
                                            solidStop to Color.Black,
                                            fadeStop to Color.Transparent,
                                            1f to Color.Transparent
                                        ),
                                        blendMode = BlendMode.DstOut
                                    )
                                } else {
                                    // Dawn rises bottom -> top
                                    val edgeY = h - (h + feather) * p
                                    val fadeStop = (edgeY / h).coerceIn(0f, 0.995f)
                                    val solidStop = ((edgeY + feather) / h).coerceIn(fadeStop + 0.001f, 0.999f)
                                    drawRect(
                                        brush = Brush.verticalGradient(
                                            0f to Color.Transparent,
                                            fadeStop to Color.Transparent,
                                            solidStop to Color.Black,
                                            1f to Color.Black
                                        ),
                                        blendMode = BlendMode.DstOut
                                    )
                                }
                            }
                        }

                        ThemeTransitionStyle.LENS_DISSOLVE,
                        ThemeTransitionStyle.RANDOM -> Unit
                    }
                }
            }
        }
    }
}

/**
 * Circular glass header toggle button with sun <-> moon morph rotation
 * and exact screen-coordinate reporting so radial/eclipse reveals burst from the tap point.
 */
@Composable
fun AnimatedThemeToggleButton(
    darkTheme: Boolean,
    bg: Color,
    tint: Color,
    onToggleFrom: (Offset) -> Unit
) {
    var centerInRoot by remember { mutableStateOf(Offset.Unspecified) }
    val rotation by animateFloatAsState(
        targetValue = if (darkTheme) 0f else 180f,
        animationSpec = tween(durationMillis = 420, easing = TransitionEasing),
        label = "ThemeIconRotation"
    )
    val scale by animateFloatAsState(
        targetValue = if (darkTheme) 1f else 0.96f,
        animationSpec = tween(durationMillis = 240),
        label = "ThemeIconScale"
    )

    Box(
        modifier = Modifier
            .size(36.dp)
            .onGloballyPositioned { coords ->
                val pos = coords.positionInRoot()
                centerInRoot = Offset(
                    x = pos.x + coords.size.width / 2f,
                    y = pos.y + coords.size.height / 2f
                )
            }
            .clip(CircleShape)
            .background(bg)
            .clickable { onToggleFrom(centerInRoot) },
        contentAlignment = Alignment.Center
    ) {
        Icon(
            painter = painterResource(if (darkTheme) ClypraIcons.ThemeLight else ClypraIcons.ThemeDark),
            contentDescription = "Toggle theme",
            tint = tint,
            modifier = Modifier
                .size(18.dp)
                .graphicsLayer {
                    rotationZ = rotation
                    scaleX = scale
                    scaleY = scale
                }
        )
    }
}
