package com.clypra.mobile.prototype.ui.editor.sheets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowCircleDown
import androidx.compose.material.icons.outlined.ArrowCircleUp
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.engine.ClipAnimationCatalog
import com.clypra.mobile.prototype.engine.ClipMotionSample
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import kotlinx.coroutines.delay
import java.util.Locale

/**
 * Flagship Text & Media Animation sheet (`In` | `Out` | `Loop`) powered by
 * `ClipAnimationCatalog` (real Cloudflare Worker API + offline built-in presets).
 * 1:1 parity with iOS `AnimationSheetView.swift` and Desktop `MotionPresetSection`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AnimationModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val haptic = LocalHapticFeedback.current
    val isDark = palette.isDark
    val cardBg = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA)
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val hairline = if (isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    val clip = store.selectedClip ?: return
    val isMedia = clip.kind == ClipKind.VIDEO || clip.kind == ClipKind.IMAGE
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var phase by remember { mutableStateOf("in") }
    var animClock by remember { mutableDoubleStateOf(0.0) }

    LaunchedEffect(Unit) {
        ClipAnimationCatalog.refreshAllIfNeeded(store.effectiveIsOnline)
    }
    LaunchedEffect(Unit) {
        val start = System.nanoTime()
        while (true) {
            animClock = (System.nanoTime() - start) / 1_000_000_000.0
            delay(33L)
        }
    }

    val presets = ClipAnimationCatalog.presets(isMedia, phase)
    val selectedId = when (phase) {
        "in" -> clip.animInId
        "out" -> clip.animOutId
        else -> clip.animLoopId
    }
    val activePreset = ClipAnimationCatalog.preset(selectedId)
    val inOutDur = when (phase) {
        "out" -> clip.animOutDuration ?: 0.5f
        else -> clip.animInDuration ?: 0.55f
    }
    val loopSpeed = clip.animLoopSpeed ?: 1.0f
    val label = if (clip.kind == ClipKind.TEXT || clip.kind == ClipKind.CAPTION) {
        clip.textContent.ifBlank { clip.name }
    } else clip.name

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 18.dp)
                .padding(bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Header
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            if (isMedia) "Clip Animation" else "Text Animation",
                            color = palette.textPrimary,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.3).sp
                        )
                        val live = ClipAnimationCatalog.hasSyncedApi
                        Surface(color = (if (live) palette.success else palette.textMuted).copy(alpha = 0.14f), shape = CircleShape) {
                            Text(
                                if (live) "Online" else "Built-in",
                                color = if (live) palette.success else palette.textMuted,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.5.dp)
                            )
                        }
                    }
                    Text(label, color = palette.textMuted, fontSize = 11.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(14.dp))
                }
            }

            // Live Animated Preview Stage
            val period = ((activePreset?.defaultDuration ?: 0.6) + 0.5).coerceAtLeast(0.8)
            val prog = (animClock % period) / period
            val sample: ClipMotionSample = if (activePreset == null) ClipMotionSample.IDENTITY else {
                val fakeDur = if (phase == "loop") 4.0 else inOutDur.toDouble().coerceAtLeast(0.2)
                val fake = clip.copy(startTimeSec = 0.0, durationSec = fakeDur)
                val evalSec = if (phase == "loop") {
                    animClock % (activePreset.defaultDuration / loopSpeed.toDouble().coerceAtLeast(0.25)).coerceAtLeast(0.3)
                } else {
                    fakeDur * prog
                }
                ClipAnimationCatalog.evaluate(fake, evalSec)
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(112.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(if (isDark) Color(0xFF0A0D12) else Color(0xFF1E2530))
                    .padding(10.dp)
            ) {
                Row(Modifier.fillMaxWidth().align(Alignment.TopCenter), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "LIVE PREVIEW · ${phase.uppercase(Locale.US)}",
                        color = Color.White.copy(alpha = 0.55f),
                        fontSize = 9.5.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold
                    )
                    Spacer(Modifier.weight(1f))
                    activePreset?.let { pr ->
                        Surface(color = palette.accentPrimary.copy(alpha = 0.18f), shape = CircleShape) {
                            Text(
                                pr.name,
                                color = palette.accentPrimary,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.5.dp)
                            )
                        }
                    }
                }
                Box(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .graphicsLayer {
                            alpha = sample.opacityMul.toFloat().coerceIn(0.05f, 1f)
                            scaleX = sample.scaleMul.toFloat().coerceIn(0.2f, 1.8f)
                            scaleY = sample.scaleMul.toFloat().coerceIn(0.2f, 1.8f)
                            rotationZ = sample.rotationDeltaDeg.toFloat()
                            translationX = (sample.translateX * 0.6).dp.toPx()
                            translationY = (sample.translateY * 0.6).dp.toPx()
                        }
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isMedia) palette.accentPrimary.copy(alpha = 0.28f) else Color.Transparent)
                        .border(if (isMedia) 1.5.dp else 0.dp, if (isMedia) palette.accentPrimary else Color.Transparent, RoundedCornerShape(10.dp))
                        .padding(horizontal = if (isMedia) 20.dp else 12.dp, vertical = if (isMedia) 12.dp else 6.dp)
                ) {
                    Text(
                        if (isMedia) "CLIP" else label.take(24),
                        color = Color.White,
                        fontSize = if (isMedia) 16.sp else 20.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1
                    )
                }
            }

            // Segmented Phase Tabs: In | Out | Loop
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(cardBg)
                    .padding(3.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                listOf("in" to "In", "out" to "Out", "loop" to "Loop").forEach { (id, title) ->
                    val active = phase == id
                    val hasVal = when (id) {
                        "in" -> clip.animInId != null
                        "out" -> clip.animOutId != null
                        else -> clip.animLoopId != null
                    }
                    Surface(
                        color = if (active) palette.textPrimary else Color.Transparent,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier
                            .weight(1f)
                            .height(32.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable {
                                phase = id
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            }
                    ) {
                        Row(horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                            Text(title, color = if (active) palette.bgCanvas else palette.textMuted, fontSize = 12.5.sp, fontWeight = if (active) FontWeight.Bold else FontWeight.Medium)
                            if (hasVal) {
                                Spacer(Modifier.width(5.dp))
                                Box(Modifier.size(5.dp).clip(CircleShape).background(if (active) palette.bgCanvas else palette.accentPrimary))
                            }
                        }
                    }
                }
            }

            // Preset Grid
            LazyVerticalGrid(
                columns = GridCells.Fixed(3),
                modifier = Modifier.fillMaxWidth().heightIn(max = 180.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                item {
                    val noneActive = selectedId == null || selectedId == "none"
                    Surface(
                        color = if (noneActive) palette.accentPrimary.copy(alpha = 0.16f) else cardBg,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(if (noneActive) 1.3.dp else 0.7.dp, if (noneActive) palette.accentPrimary else hairline),
                        modifier = Modifier
                            .height(62.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable {
                                store.updateSelectedAnimation(phase, null)
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            }
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                            Icon(Icons.Outlined.Block, contentDescription = null, tint = if (noneActive) palette.accentPrimary else palette.textMuted, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.height(3.dp))
                            Text("None", color = if (noneActive) palette.accentPrimary else palette.textMuted, fontSize = 11.sp, fontWeight = if (noneActive) FontWeight.Bold else FontWeight.Medium)
                        }
                    }
                }
                items(presets, key = { it.id }) { preset ->
                    val active = selectedId == preset.id
                    Surface(
                        color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else cardBg,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(if (active) 1.3.dp else 0.7.dp, if (active) palette.accentPrimary else hairline),
                        modifier = Modifier
                            .height(62.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable {
                                store.updateSelectedAnimation(
                                    phase = phase,
                                    presetId = preset.id,
                                    duration = if (phase == "loop") null else preset.defaultDuration.toFloat(),
                                    loopSpeed = if (phase == "loop") loopSpeed else null
                                )
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            }
                    ) {
                        Box(Modifier.padding(6.dp)) {
                            if (preset.isFromApi) {
                                Box(Modifier.align(Alignment.TopEnd).size(5.dp).clip(CircleShape).background(palette.success))
                            }
                            Column(
                                modifier = Modifier.align(Alignment.Center),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(3.dp)
                            ) {
                                Icon(
                                    when (phase) {
                                        "in" -> Icons.Outlined.ArrowCircleDown
                                        "out" -> Icons.Outlined.ArrowCircleUp
                                        else -> Icons.Outlined.Repeat
                                    },
                                    contentDescription = null,
                                    tint = if (active) palette.accentPrimary else palette.textPrimary,
                                    modifier = Modifier.size(18.dp)
                                )
                                Text(
                                    preset.name,
                                    color = if (active) palette.accentPrimary else palette.textPrimary,
                                    fontSize = 11.sp,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            // Duration / Speed Control
            if (activePreset != null) {
                Surface(color = cardBg, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                        if (phase == "loop") {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text("Loop Speed", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                Text(String.format(Locale.US, "%.2f×", loopSpeed), color = palette.accentPrimary, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                            }
                            Slider(
                                value = loopSpeed,
                                onValueChange = {
                                    store.beginHistoryGesture()
                                    store.updateSelectedAnimation("loop", selectedId, loopSpeed = it, recordHistory = false)
                                },
                                onValueChangeFinished = { store.commitHistoryGesture("Animation Speed") },
                                valueRange = 0.4f..2.5f,
                                colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent)
                            )
                        } else {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text("Duration", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                Text(String.format(Locale.US, "%.2fs", inOutDur), color = palette.accentPrimary, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                            }
                            Slider(
                                value = inOutDur,
                                onValueChange = {
                                    store.beginHistoryGesture()
                                    store.updateSelectedAnimation(phase, selectedId, duration = it, recordHistory = false)
                                },
                                onValueChangeFinished = { store.commitHistoryGesture("Animation Duration") },
                                valueRange = 0.15f..clip.durationSec.toFloat().coerceIn(0.3f, 3.0f),
                                colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent)
                            )
                        }
                    }
                }
            }
        }
    }
}
