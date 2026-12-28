package com.clypra.mobile.prototype.ui.editor.sheets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Flip
import androidx.compose.material.icons.outlined.History
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TransformBlendSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val cardBg = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA)
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val target = store.selectedClip ?: return
    var opacity by remember(target.id, target.opacity) { mutableStateOf(target.opacity) }
    val blendModes = listOf("Normal", "Multiply", "Screen", "Overlay")
    val fitModes = listOf("Fit" to "Fit", "Fill" to "Fill", "Stretch" to "Stretch", "Original" to "Orig")
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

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
                .padding(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        "Transform & Blend",
                        color = palette.textPrimary,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.3).sp
                    )
                    Text(
                        "Drag, pinch, or rotate on canvas",
                        color = palette.textMuted,
                        fontSize = 11.5.sp
                    )
                }
                Box(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(palette.accentPrimary.copy(alpha = 0.14f))
                        .clickable { store.resetSelectedTransform() }
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Reset", color = palette.accentPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.width(8.dp))
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(14.dp))
                }
            }

            // Numeric Position / Scale / Rotation Readout Strip
            Surface(
                color = cardBg,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(0.75.dp, palette.borderDefault.copy(alpha = 0.5f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(Modifier.padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("POS X / Y", color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            String.format(java.util.Locale.US, "%.0f%%, %.0f%%", target.offsetX * 100f, target.offsetY * 100f),
                            color = palette.textPrimary, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold
                        )
                    }
                    Box(Modifier.width(0.7.dp).height(22.dp).background(palette.borderDefault.copy(alpha = 0.6f)))
                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("SCALE", color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            String.format(java.util.Locale.US, "%.0f%%", target.scale * 100f),
                            color = palette.accentPrimary, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold
                        )
                    }
                    Box(Modifier.width(0.7.dp).height(22.dp).background(palette.borderDefault.copy(alpha = 0.6f)))
                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("ROTATE", color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            String.format(java.util.Locale.US, "%.0f°", target.rotationDeg),
                            color = palette.textPrimary, fontSize = 11.5.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold
                        )
                    }
                }
            }

            // Canvas Fit & Flip card
            Surface(
                color = cardBg,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(0.75.dp, palette.borderDefault.copy(alpha = 0.5f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("CANVAS FIT", color = palette.textMuted, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.6.sp)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        fitModes.forEach { (id, label) ->
                            val active = target.fitMode == id
                            TransformPillButton(
                                label = label,
                                active = active,
                                modifier = Modifier.weight(1f)
                            ) { store.updateSelectedTransform(fitMode = id, label = "$id to Canvas") }
                        }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TransformToggleIconButton(
                            label = "Flip H",
                            active = target.flipX,
                            rotateDeg = 0f,
                            modifier = Modifier.weight(1f)
                        ) { store.updateSelectedTransform(flipX = !target.flipX, label = "Flip Horizontal") }
                        TransformToggleIconButton(
                            label = "Flip V",
                            active = target.flipY,
                            rotateDeg = 90f,
                            modifier = Modifier.weight(1f)
                        ) { store.updateSelectedTransform(flipY = !target.flipY, label = "Flip Vertical") }
                    }
                }
            }

            // Opacity & Blend Mode card
            Surface(
                color = cardBg,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(0.75.dp, palette.borderDefault.copy(alpha = 0.5f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("OPACITY", color = palette.textMuted, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.6.sp, modifier = Modifier.weight(1f))
                        Text(
                            "${(opacity * 100).toInt()}%",
                            color = palette.accentPrimary,
                            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum")
                        )
                    }
                    Slider(
                        value = opacity,
                        onValueChange = { opacity = it },
                        valueRange = 0f..1f,
                        onValueChangeFinished = {
                            store.updateSelectedTransform(opacity = opacity, label = "Adjust Opacity")
                        },
                        colors = SliderDefaults.colors(
                            thumbColor = palette.accentPrimary,
                            activeTrackColor = palette.accentPrimary,
                            inactiveTrackColor = palette.borderDefault,
                            activeTickColor = Color.Transparent,
                            inactiveTickColor = Color.Transparent
                        )
                    )
                    Text("BLEND MODE", color = palette.textMuted, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.6.sp)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        blendModes.forEach { mode ->
                            TransformPillButton(
                                label = mode,
                                active = target.blendMode == mode,
                                modifier = Modifier.weight(1f)
                            ) { store.updateSelectedTransform(blendMode = mode, label = "Blend $mode") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TransformPillButton(
    label: String,
    active: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (active) palette.accentPrimary else palette.surfaceCard,
        shape = RoundedCornerShape(10.dp),
        border = if (active) null else BorderStroke(0.75.dp, palette.borderDefault.copy(alpha = 0.65f)),
        modifier = modifier
            .height(36.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                label,
                color = if (active) palette.accentOnPrimary else palette.textPrimary,
                fontSize = 12.sp,
                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                maxLines = 1
            )
        }
    }
}

@Composable
private fun TransformToggleIconButton(
    label: String,
    active: Boolean,
    rotateDeg: Float,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (active) palette.accentPrimary else palette.surfaceCard,
        shape = RoundedCornerShape(10.dp),
        border = if (active) null else BorderStroke(0.75.dp, palette.borderDefault.copy(alpha = 0.65f)),
        modifier = modifier
            .height(38.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
            Icon(
                Icons.Outlined.Flip,
                contentDescription = null,
                tint = if (active) palette.accentOnPrimary else palette.textPrimary,
                modifier = Modifier.size(16.dp).rotate(rotateDeg)
            )
            Spacer(Modifier.width(6.dp))
            Text(
                label,
                color = if (active) palette.accentOnPrimary else palette.textPrimary,
                fontSize = 12.5.sp,
                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HistoryModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val cardBg = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA)
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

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
                .padding(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        "Edit History",
                        color = palette.textPrimary,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.3).sp
                    )
                    Text(
                        if (store.history.isEmpty()) "No changes yet" else "${store.history.size} action(s) in this session",
                        color = palette.textMuted,
                        fontSize = 11.5.sp
                    )
                }
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(14.dp))
                }
            }

            if (store.history.isEmpty()) {
                Surface(color = cardBg, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 32.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            Icons.Outlined.History,
                            contentDescription = null,
                            tint = palette.textMuted.copy(alpha = 0.75f),
                            modifier = Modifier.size(28.dp)
                        )
                        Text("No edits recorded yet", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            "Splits, trims, transforms, and text edits appear here for instant Undo.",
                            color = palette.textMuted,
                            fontSize = 12.sp,
                            textAlign = TextAlign.Center
                        )
                    }
                }
            } else {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height((store.history.size.coerceAtMost(6) * 58).dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    store.history.forEachIndexed { i, cmd ->
                        val current = i == store.historyCursor
                        Surface(
                            color = if (current) palette.accentPrimary.copy(alpha = 0.14f) else cardBg,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(if (current) 1.25.dp else 0.75.dp, if (current) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.5f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .clickable { store.jumpToHistory(i) }
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 11.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(24.dp)
                                        .clip(CircleShape)
                                        .background(if (current) palette.accentPrimary else palette.surfaceCard),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        "${i + 1}",
                                        color = if (current) palette.accentOnPrimary else palette.textMuted,
                                        style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                    )
                                }
                                Spacer(Modifier.width(12.dp))
                                Text(
                                    cmd.label,
                                    color = palette.textPrimary,
                                    fontSize = 13.5.sp,
                                    fontWeight = if (current) FontWeight.Bold else FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                Text(
                                    cmd.timestampLabel,
                                    color = palette.textMuted,
                                    style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.sp, fontFeatureSettings = "tnum")
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
