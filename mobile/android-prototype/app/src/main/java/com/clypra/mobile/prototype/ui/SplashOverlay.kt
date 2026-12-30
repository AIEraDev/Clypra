package com.clypra.mobile.prototype.ui

import android.graphics.RuntimeShader
import android.os.Build
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import com.clypra.mobile.prototype.state.PrototypeStore
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.cos
import kotlin.math.sin

private val SplashExitEasing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)

private const val AURORA_AGSL = """
uniform float2 uResolution;
uniform float uTime;
uniform float uIntensity;

half4 main(float2 fragCoord) {
    float2 uv = fragCoord / max(uResolution, float2(1.0));
    float aspect = uResolution.x / max(uResolution.y, 1.0);
    float2 p = uv - float2(0.5);
    p.x *= aspect;

    // Drifting dual-lobe cyan / midnight aurora
    float2 c1 = float2(0.22 * sin(uTime * 1.15), -0.06 + 0.14 * cos(uTime * 0.85));
    float2 c2 = float2(-0.20 * cos(uTime * 0.90), 0.10 + 0.12 * sin(uTime * 1.10));

    float d1 = length(p - c1);
    float d2 = length(p - c2);

    float glow1 = exp(-d1 * d1 * 5.2);
    float glow2 = exp(-d2 * d2 * 6.5);

    half3 base = half3(0.027, 0.039, 0.055);
    half3 cyan = half3(0.353, 0.722, 0.831);
    half3 deepTeal = half3(0.055, 0.290, 0.384);

    half3 col = base
        + cyan * half(glow1 * 0.28 * uIntensity)
        + deepTeal * half(glow2 * 0.42 * uIntensity);

    // Subtle filmic vignette
    float vig = 1.0 - smoothstep(0.35, 1.15, length(uv - float2(0.5)));
    col *= half(0.84 + 0.16 * vig);

    return half4(col, 1.0);
}
"""

/**
 * Option A — Cinema Frame Splice GPU Splash Screen:
 * - Android 13+ runs a real AGSL RuntimeShader drifting cyan-obsidian aurora on the GPU
 * - API 24-32 falls back gracefully to a matching Compose radial-gradient aurora
 * - Two tilted overlapping video frames snap cleanly into Clypra's brand silhouette
 * - Triggers a crisp haptic detent at splice lock, then smoothly scales & fades into Home v3
 */
@Composable
fun CinemaFrameSpliceSplash(store: PrototypeStore) {
    var visible by remember { mutableStateOf(!store.skipInitialSplash) }
    val haptic = LocalHapticFeedback.current

    val spliceProgress = remember { Animatable(0f) }
    val lockPulse = remember { Animatable(0f) }
    val exitProgress = remember { Animatable(0f) }
    val shaderTime = remember { Animatable(0f) }

    val runtimeShader = remember {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try { RuntimeShader(AURORA_AGSL) } catch (_: Exception) { null }
        } else {
            null
        }
    }

    LaunchedEffect(store.splashReplayTrigger) {
        if (store.skipInitialSplash && store.splashReplayTrigger == 0) {
            visible = false
            return@LaunchedEffect
        }
        visible = true
        spliceProgress.snapTo(0f)
        lockPulse.snapTo(0f)
        exitProgress.snapTo(0f)
        shaderTime.snapTo(0f)

        if (store.scenario.reduceMotion) {
            spliceProgress.snapTo(1f)
            delay(220L)
            exitProgress.animateTo(1f, tween(180))
            visible = false
            return@LaunchedEffect
        }

        // Continuous GPU shader clock running smoothly alongside the choreography
        val shaderJob = launch {
            shaderTime.animateTo(
                targetValue = 4.2f,
                animationSpec = tween(durationMillis = 1280, easing = LinearEasing)
            )
        }

        // Phase 1: Dual frames glide in & spring-snap into Clypra's overlapping mark
        spliceProgress.animateTo(
            targetValue = 1f,
            animationSpec = spring(dampingRatio = 0.72f, stiffness = 340f)
        )

        // Subtle cyan splice-lock flash + haptic detent
        if (store.scenario.hapticsEnabled) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }
        launch {
            lockPulse.animateTo(1f, tween(110))
            lockPulse.animateTo(0f, tween(280, easing = SplashExitEasing))
        }

        // Brief calm beat before revealing Home v3
        delay(220L)

        // Phase 2: Subtle optical scale + fade directly into Home v3's matching hero glow
        exitProgress.animateTo(
            targetValue = 1f,
            animationSpec = tween(durationMillis = 420, easing = SplashExitEasing)
        )
        shaderJob.cancel()
        visible = false
    }

    if (!visible) return

    val exit = exitProgress.value
    val enter = spliceProgress.value
    val pulse = lockPulse.value
    val time = shaderTime.value

    Box(
        modifier = Modifier
            .fillMaxSize()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {}
            )
            .graphicsLayer {
                alpha = (1f - exit).coerceIn(0f, 1f)
            }
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            val cx = w / 2f
            val cy = h / 2f
            val intensity = (0.65f + 0.35f * enter + 0.45f * pulse) * (1f - exit * 0.35f)

            // GPU shader backdrop (AGSL RuntimeShader on Android 13+, radial fallback below)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && runtimeShader != null) {
                runtimeShader.setFloatUniform("uResolution", w, h)
                runtimeShader.setFloatUniform("uTime", time)
                runtimeShader.setFloatUniform("uIntensity", intensity)
                drawRect(brush = ShaderBrush(runtimeShader))
            } else {
                drawRect(color = Color(0xFF070A0E))
                val driftX = cx + w * 0.16f * sin(time * 1.15f)
                val driftY = cy + h * 0.10f * cos(time * 0.85f)
                drawRect(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            Color(0xFF5AB8D4).copy(alpha = (0.28f * intensity).coerceIn(0f, 0.45f)),
                            Color(0xFF0E4A62).copy(alpha = (0.16f * intensity).coerceIn(0f, 0.30f)),
                            Color.Transparent
                        ),
                        center = Offset(driftX, driftY),
                        radius = maxOf(w, h) * 0.55f
                    )
                )
            }

            // Choreographed dual overlapping cinema frames snapping into the Clypra mark
            val frameW = 54.dp.toPx()
            val frameH = 36.dp.toPx()
            val corner = CornerRadius(4.dp.toPx(), 4.dp.toPx())
            val strokeW = 3.2.dp.toPx()
            val spreadPx = (1f - enter) * 56.dp.toPx()
            val markScale = (0.88f + 0.12f * enter + 0.18f * exit + 0.03f * pulse)
            val markAlpha = (enter * 2.2f).coerceIn(0f, 1f)
            val strokeColor = if (pulse > 0.01f) {
                androidx.compose.ui.graphics.lerp(
                    Color(0xFFEDF2F4),
                    Color(0xFF86CDE0),
                    (pulse * 0.65f).coerceIn(0f, 0.65f)
                )
            } else {
                Color(0xFFEDF2F4)
            }

            val finalLeftDx = -19.dp.toPx() - spreadPx
            val finalLeftDy = -4.dp.toPx()
            val finalRightDx = 19.dp.toPx() + spreadPx
            val finalRightDy = 4.dp.toPx()

            val leftRot = -8f - (1f - enter) * 14f
            val rightRot = 6.5f + (1f - enter) * 14f

            // Subtle ambient cyan splice flash right behind the locked frames
            if (pulse > 0.01f) {
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            Color(0xFF5AB8D4).copy(alpha = 0.32f * pulse),
                            Color.Transparent
                        ),
                        center = Offset(cx, cy),
                        radius = 88.dp.toPx() * (1f + 0.4f * (1f - pulse))
                    ),
                    center = Offset(cx, cy),
                    radius = 96.dp.toPx()
                )
            }

            // Left cinema frame
            translate(left = cx + finalLeftDx * markScale, top = cy + finalLeftDy * markScale) {
                rotate(degrees = leftRot, pivot = Offset.Zero) {
                    val rw = frameW * markScale
                    val rh = frameH * markScale
                    drawRoundRect(
                        color = Color(0xFF0B0E12).copy(alpha = 0.85f * markAlpha),
                        topLeft = Offset(-rw / 2f, -rh / 2f),
                        size = Size(rw, rh),
                        cornerRadius = corner
                    )
                    drawRoundRect(
                        color = strokeColor.copy(alpha = markAlpha),
                        topLeft = Offset(-rw / 2f, -rh / 2f),
                        size = Size(rw, rh),
                        cornerRadius = corner,
                        style = Stroke(width = strokeW * markScale)
                    )
                }
            }

            // Right cinema frame (overlapping on top, matching Clypra's official mark)
            translate(left = cx + finalRightDx * markScale, top = cy + finalRightDy * markScale) {
                rotate(degrees = rightRot, pivot = Offset.Zero) {
                    val rw = frameW * markScale
                    val rh = frameH * markScale
                    drawRoundRect(
                        color = Color(0xFF0B0E12).copy(alpha = 0.94f * markAlpha),
                        topLeft = Offset(-rw / 2f, -rh / 2f),
                        size = Size(rw, rh),
                        cornerRadius = corner
                    )
                    drawRoundRect(
                        color = strokeColor.copy(alpha = markAlpha),
                        topLeft = Offset(-rw / 2f, -rh / 2f),
                        size = Size(rw, rh),
                        cornerRadius = corner,
                        style = Stroke(width = strokeW * markScale)
                    )
                }
            }
        }
    }
}
