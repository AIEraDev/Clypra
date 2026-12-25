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
fun ExportSettingsModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Export Settings", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            if (store.scenario.lowBattery) {
                Surface(color = palette.surfaceRaised, shape = RoundedCornerShape(ClypraRadius.sm), border = BorderStroke(1.dp, palette.warning)) {
                    Row(Modifier.padding(ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = palette.warning)
                        Spacer(Modifier.width(ClypraSpacing.sm))
                        Text("Battery is low (11%). Exporting at 1080p uses less power than 4K.", color = palette.textPrimary, fontSize = 12.sp)
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                listOf("720p", "1080p", "4K").forEach { r ->
                    StyleChip(r, store.exportConfig.resolution == r, Modifier.weight(1f)) {
                        store.exportConfig = store.exportConfig.copy(resolution = r)
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                listOf(24, 30, 60).forEach { f ->
                    StyleChip("${f} fps", store.exportConfig.fps == f, Modifier.weight(1f)) {
                        store.exportConfig = store.exportConfig.copy(fps = f)
                    }
                }
            }
            Text("Estimated file size: ~${store.exportConfig.estimatedSizeMb} MB", color = palette.textMuted)
            Button(
                onClick = {
                    store.activeSheet = EditorSheet.NONE
                    store.exportProgress = 0f
                    store.exportStage = ExportStage.RUNNING
                },
                modifier = Modifier.fillMaxWidth().height(50.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
            ) { Text("Start Export", fontWeight = FontWeight.Bold) }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@Composable
fun ExportProgressAndResultOverlay(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    var confirmCancel by remember { mutableStateOf(false) }

    LaunchedEffect(store.exportStage) {
        if (store.exportStage == ExportStage.RUNNING) {
            while (store.exportProgress < 1f && store.exportStage == ExportStage.RUNNING) {
                delay(90L)
                store.exportProgress = (store.exportProgress + 0.04f).coerceAtMost(1f)
                if (store.scenario.exportShouldFail && store.exportProgress >= 0.52f) {
                    store.exportFailureReason = "Simulated storage/encoder error at 52%."
                    store.exportStage = ExportStage.FAILED
                    break
                }
            }
            if (store.exportStage == ExportStage.RUNNING && store.exportProgress >= 1f) {
                store.exportStage = ExportStage.COMPLETE
            }
        }
    }

    Box(
        modifier = Modifier.fillMaxSize().background(palette.bgCanvas.copy(alpha = 0.96f)).padding(ClypraSpacing.xl),
        contentAlignment = Alignment.Center
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            when (store.exportStage) {
                ExportStage.RUNNING -> {
                    CircularProgressIndicator(progress = { store.exportProgress }, color = palette.accentPrimary, modifier = Modifier.size(72.dp))
                    Text("${(store.exportProgress * 100).toInt()}%", color = palette.textPrimary, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                    Text("Rendering ${store.exportConfig.resolution} @ ${store.exportConfig.fps}fps…", color = palette.textMuted)
                    Text("Background export active — you can switch apps safely.", color = palette.textMuted, fontSize = 12.sp)
                    OutlinedButton(onClick = {
                        if (store.exportProgress > 0.15f) confirmCancel = true else store.exportStage = ExportStage.IDLE
                    }) { Text("Cancel Export") }
                }
                ExportStage.COMPLETE -> {
                    Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = palette.success, modifier = Modifier.size(64.dp))
                    Text("Export Complete", color = palette.textPrimary, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                    Text("Saved to Gallery · ${store.exportConfig.resolution} (${store.exportConfig.estimatedSizeMb} MB)", color = palette.textMuted)
                    Row(horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
                        Button(
                            onClick = { store.showToast("Opened system Share Sheet (mock)") },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                        ) {
                            Icon(Icons.Outlined.Share, contentDescription = null)
                            Spacer(Modifier.width(ClypraSpacing.xs))
                            Text("Share")
                        }
                        OutlinedButton(onClick = {
                            store.exportStage = ExportStage.IDLE
                            store.activeSheet = EditorSheet.SEND_TO_DESKTOP
                        }) { Text("Send to Desktop") }
                    }
                    TextButton(onClick = { store.exportStage = ExportStage.IDLE }) { Text("Done") }
                }
                ExportStage.FAILED -> {
                    Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = palette.danger, modifier = Modifier.size(64.dp))
                    Text("Export Failed", color = palette.textPrimary, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                    Text(store.exportFailureReason, color = palette.textMuted)
                    Row(horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
                        Button(
                            onClick = {
                                store.scenario = store.scenario.copy(exportShouldFail = false)
                                store.exportConfig = store.exportConfig.copy(resolution = "1080p")
                                store.exportProgress = 0f
                                store.exportStage = ExportStage.RUNNING
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                        ) { Text("Retry at 1080p") }
                        OutlinedButton(onClick = { store.exportStage = ExportStage.IDLE }) { Text("Back to Editor") }
                    }
                }
                ExportStage.IDLE -> {}
            }
        }
    }

    if (confirmCancel) {
        AlertDialog(
            onDismissRequest = { confirmCancel = false },
            title = { Text("Cancel export?") },
            text = { Text("Progress (${(store.exportProgress * 100).toInt()}%) will be discarded. Your project stays saved.") },
            confirmButton = {
                Button(
                    onClick = { confirmCancel = false; store.exportStage = ExportStage.IDLE },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = palette.onDanger)
                ) { Text("Stop Export") }
            },
            dismissButton = { TextButton(onClick = { confirmCancel = false }) { Text("Keep Exporting") } }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SendToDesktopModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    LaunchedEffect(store.activeSheet, store.scenario.isOnline) {
        if (store.activeSheet == EditorSheet.SEND_TO_DESKTOP) {
            store.transferStage = if (store.scenario.isOnline) TransferStage.SCANNING else TransferStage.OFFLINE
            store.transferProgress = 0f
        }
    }
    LaunchedEffect(store.transferStage) {
        if (store.transferStage == TransferStage.WAITING_APPROVAL) {
            delay(900L)
            store.transferStage = TransferStage.TRANSFERRING
        }
        if (store.transferStage == TransferStage.TRANSFERRING) {
            while (store.transferProgress < 1f) {
                delay(120L)
                store.transferProgress = (store.transferProgress + 0.1f).coerceAtMost(1f)
            }
            store.transferStage = TransferStage.COMPLETE
        }
    }

    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Send to Clypra Desktop (LocalSend v2)", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            when (store.transferStage) {
                TransferStage.OFFLINE -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WifiOff, contentDescription = null, tint = palette.warning)
                        Spacer(Modifier.width(ClypraSpacing.sm))
                        Text("Offline — connect phone and desktop to the same Wi-Fi network.", color = palette.textMuted)
                    }
                    OutlinedButton(onClick = {
                        store.scenario = store.scenario.copy(isOnline = true)
                        store.transferStage = TransferStage.SCANNING
                    }) { Text("Simulate Reconnect & Scan") }
                }
                TransferStage.SCANNING, TransferStage.IDLE -> {
                    Surface(color = palette.surfaceRaised, shape = RoundedCornerShape(ClypraRadius.md), modifier = Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.Devices, contentDescription = null, tint = palette.accentPrimary)
                            Spacer(Modifier.width(ClypraSpacing.md))
                            Column(Modifier.weight(1f)) {
                                Text(store.transferDeviceName, color = palette.textPrimary, fontWeight = FontWeight.SemiBold)
                                Text("LAN 192.168.1.42:53317", color = palette.textMuted, fontSize = 12.sp)
                            }
                            Button(
                                onClick = { store.transferStage = TransferStage.WAITING_APPROVAL },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                            ) { Text("Send") }
                        }
                    }
                    OutlinedButton(
                        onClick = { store.transferStage = TransferStage.WAITING_APPROVAL },
                        modifier = Modifier.fillMaxWidth().height(48.dp)
                    ) {
                        Icon(Icons.Outlined.QrCodeScanner, contentDescription = null)
                        Spacer(Modifier.width(ClypraSpacing.sm))
                        Text("Scan Desktop QR Code")
                    }
                }
                TransferStage.WAITING_APPROVAL -> {
                    Text("Waiting for approval on ${store.transferDeviceName}…", color = palette.textPrimary)
                }
                TransferStage.TRANSFERRING -> {
                    Text("Transferring project bundle… ${(store.transferProgress * 100).toInt()}%", color = palette.textPrimary)
                }
                TransferStage.COMPLETE -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = palette.success)
                        Spacer(Modifier.width(ClypraSpacing.sm))
                        Text("Sent! Open Clypra Desktop to continue editing.", color = palette.textPrimary, fontWeight = FontWeight.SemiBold)
                    }
                }
                TransferStage.DECLINED -> {
                    Text("Desktop declined the transfer.", color = palette.danger)
                }
            }
            Spacer(Modifier.height(ClypraSpacing.lg))
        }
    }
}
