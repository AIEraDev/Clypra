package com.clypra.mobile.prototype.ui.editor.sheets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.WifiOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.DummyFixtures
import com.clypra.mobile.prototype.model.MediaAsset
import com.clypra.mobile.prototype.model.MediaKind
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.ExportStage
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.state.TransferStage
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.ClypraSpacing
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import kotlinx.coroutines.delay


import com.clypra.mobile.prototype.ui.ClypraIcons

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TransformBlendSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val target = store.selectedClip ?: return
    var opacity by remember(target.id, target.opacity) { mutableStateOf(target.opacity) }
    val blendModes = listOf("Normal", "Multiply", "Screen", "Overlay")

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet)
    ) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Transform & Blend", color = palette.textPrimary, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextButton(onClick = { store.resetSelectedTransform() }) { Text("Reset") }
            }
            Text("Drag, pinch, or rotate the overlay directly on the preview above.", color = palette.textMuted, fontSize = 12.sp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                StyleChip("Fit", target.fitMode == "Fit", Modifier.weight(1f)) {
                    store.updateSelectedTransform(fitMode = "Fit", label = "Fit to Canvas")
                }
                StyleChip("Fill", target.fitMode == "Fill", Modifier.weight(1f)) {
                    store.updateSelectedTransform(fitMode = "Fill", label = "Fill Canvas")
                }
                StyleChip("Stretch", target.fitMode == "Stretch", Modifier.weight(1f)) {
                    store.updateSelectedTransform(fitMode = "Stretch", label = "Stretch to Canvas")
                }
                StyleChip("Original", target.fitMode == "Original", Modifier.weight(1f)) {
                    store.updateSelectedTransform(fitMode = "Original", label = "Original Size")
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                StyleChip("Flip H", target.flipX, Modifier.weight(1f)) {
                    store.updateSelectedTransform(flipX = !target.flipX, label = "Flip Horizontal")
                }
                StyleChip("Flip V", target.flipY, Modifier.weight(1f)) {
                    store.updateSelectedTransform(flipY = !target.flipY, label = "Flip Vertical")
                }
            }
            Text("Opacity (${(opacity * 100).toInt()}%)", color = palette.textMuted, fontSize = 12.sp)
            Slider(
                value = opacity,
                onValueChange = { opacity = it },
                valueRange = 0f..1f,
                onValueChangeFinished = {
                    store.updateSelectedTransform(opacity = opacity, label = "Adjust Opacity")
                }
            )
            Text("Blend Mode", color = palette.textMuted, fontSize = 12.sp)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                blendModes.forEach { mode ->
                    StyleChip(mode, target.blendMode == mode, Modifier.weight(1f)) {
                        store.updateSelectedTransform(blendMode = mode, label = "Blend $mode")
                    }
                }
            }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HistoryModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet)
    ) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
            Text("Edit History (Command Journal)", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            if (store.history.isEmpty()) {
                Text("No edits recorded yet in this session.", color = palette.textMuted)
            } else {
                store.history.forEachIndexed { i, cmd ->
                    val current = i == store.historyCursor
                    Surface(
                        color = if (current) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                        shape = RoundedCornerShape(ClypraRadius.sm),
                        border = BorderStroke(1.dp, if (current) palette.accentPrimary else palette.borderDefault),
                        modifier = Modifier.fillMaxWidth().clickable { store.jumpToHistory(i) }
                    ) {
                        Row(Modifier.padding(ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
                            Text(cmd.label, color = palette.textPrimary, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                            Text(cmd.timestampLabel, color = palette.textMuted, fontSize = 12.sp)
                        }
                    }
                }
            }
            Spacer(Modifier.height(ClypraSpacing.lg))
        }
    }
}
