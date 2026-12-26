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
import androidx.compose.material3.TextButton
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
fun AudioVoiceOverSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    LaunchedEffect(store.isRecordingVoiceOver) {
        while (store.isRecordingVoiceOver) {
            delay(200L)
            store.voiceOverSeconds += 0.2
        }
    }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet)
    ) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Audio & Voice-Over", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            val audioAssets = DummyFixtures.mediaLibrary.filter { it.kind == MediaKind.AUDIO }
            audioAssets.forEach { track ->
                Surface(color = palette.surfaceRaised, shape = RoundedCornerShape(ClypraRadius.sm), modifier = Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(track.name, color = palette.textPrimary, fontWeight = FontWeight.SemiBold)
                            Text(store.formatTimecode(track.durationSec), color = palette.textMuted, fontSize = 12.sp)
                        }
                        Button(
                            onClick = { store.importMediaAssets(listOf(track), asOverlay = false) },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                        ) { Text("Add") }
                    }
                }
            }
            if (!store.scenario.permissionsGranted) {
                Surface(color = palette.surfaceRaised, shape = RoundedCornerShape(ClypraRadius.sm), border = BorderStroke(1.dp, palette.warning)) {
                    Row(Modifier.padding(ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.Mic, contentDescription = null, tint = palette.warning)
                        Spacer(Modifier.width(ClypraSpacing.sm))
                        Text("Microphone denied — enable to record voice-over.", color = palette.textPrimary, modifier = Modifier.weight(1f), fontSize = 12.sp)
                        TextButton(onClick = { store.scenario = store.scenario.copy(permissionsGranted = true) }) { Text("Allow") }
                    }
                }
            } else {
                Button(
                    onClick = {
                        if (store.isRecordingVoiceOver) {
                            store.isRecordingVoiceOver = false
                            store.addVoiceOverClip(store.voiceOverSeconds)
                            store.voiceOverSeconds = 0.0
                            store.activeSheet = EditorSheet.NONE
                        } else {
                            store.voiceOverSeconds = 0.0
                            store.isRecordingVoiceOver = true
                        }
                    },
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (store.isRecordingVoiceOver) palette.danger else palette.surfaceRaised,
                        contentColor = if (store.isRecordingVoiceOver) palette.onDanger else palette.textPrimary
                    )
                ) {
                    Icon(Icons.Outlined.Mic, contentDescription = null)
                    Spacer(Modifier.width(ClypraSpacing.sm))
                    Text(
                        if (store.isRecordingVoiceOver) "Stop Voice-Over (${store.formatTimecode(store.voiceOverSeconds)})"
                        else "Record Voice-Over"
                    )
                }
            }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FiltersEffectsSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val target = store.selectedClip ?: store.activeProject?.clips?.firstOrNull()
    var exposure by remember(target?.id, target?.exposure) { mutableStateOf(target?.exposure ?: 0f) }
    var contrast by remember(target?.id, target?.contrast) { mutableStateOf(target?.contrast ?: 1f) }
    var saturation by remember(target?.id, target?.saturation) { mutableStateOf(target?.saturation ?: 1f) }
    val presets = listOf("None", "Cinematic", "Warm", "Cool", "B&W")
    val effects = listOf("None", "Blur", "Glow", "Grain")

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet)
    ) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Filters, Color & Effects", color = palette.textPrimary, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextButton(onClick = {
                    exposure = 0f; contrast = 1f; saturation = 1f
                    store.updateSelectedColorAndEffect(
                        filterPreset = "None",
                        exposure = 0f,
                        contrast = 1f,
                        saturation = 1f,
                        effectKind = "None"
                    )
                }) { Text("Reset") }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                presets.forEach { p ->
                    StyleChip(p, target?.filterPreset == p, Modifier.weight(1f)) {
                        store.updateSelectedColorAndEffect(filterPreset = p)
                    }
                }
            }
            Text("Exposure (${String.format("%.2f EV", exposure)})", color = palette.textMuted, fontSize = 12.sp)
            Slider(value = exposure, onValueChange = {
                exposure = it
                store.updateSelectedColorAndEffect(exposure = it)
            }, valueRange = -1.5f..1.5f)
            Text("Contrast (${String.format("%.2f", contrast)})", color = palette.textMuted, fontSize = 12.sp)
            Slider(value = contrast, onValueChange = {
                contrast = it
                store.updateSelectedColorAndEffect(contrast = it)
            }, valueRange = 0.4f..1.8f)
            Text("Saturation (${String.format("%.2f", saturation)})", color = palette.textMuted, fontSize = 12.sp)
            Slider(value = saturation, onValueChange = {
                saturation = it
                store.updateSelectedColorAndEffect(saturation = it)
            }, valueRange = 0f..2f)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                effects.forEach { e ->
                    StyleChip(e, target?.effectKind == e, Modifier.weight(1f)) {
                        store.updateSelectedColorAndEffect(effectKind = e)
                    }
                }
            }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}
