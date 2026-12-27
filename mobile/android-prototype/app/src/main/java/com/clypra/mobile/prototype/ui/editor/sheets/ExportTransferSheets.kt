package com.clypra.mobile.prototype.ui.editor.sheets

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.WifiOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.engine.VideoExportEngine
import com.clypra.mobile.prototype.platform.PlatformShareHelper
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.ExportStage
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.state.TransferStage
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import kotlinx.coroutines.delay

@Composable
internal fun SheetDragHandlePill() {
    val palette = LocalClypraPalette.current
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 10.dp, bottom = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .size(width = 36.dp, height = 4.dp)
                .clip(CircleShape)
                .background(palette.textMuted.copy(alpha = 0.35f))
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExportSettingsModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val hairline = if (isDark) Color.White.copy(alpha = 0.065f) else palette.borderDefault
    val proj = store.activeProject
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
                .padding(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Export Video", color = palette.textPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp)
                    Text(
                        "${proj?.aspectRatio ?: store.defaultAspect} · ${store.formatTimecode(proj?.totalDurationSec ?: 0.0)} · H.264 MP4",
                        color = palette.textMuted,
                        fontSize = 12.sp
                    )
                }
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(16.dp))
                }
            }

            if (store.scenario.lowBattery) {
                Surface(
                    color = palette.warning.copy(alpha = 0.14f),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = palette.warning, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Battery low (11%). 1080p uses noticeably less power than 4K.", color = palette.textPrimary, fontSize = 12.sp)
                    }
                }
            }

            Surface(
                color = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Resolution", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("720p", "1080p", "4K").forEach { r ->
                                SegmentedPill(r, store.exportConfig.resolution == r, Modifier.weight(1f)) {
                                    store.exportConfig = store.exportConfig.copy(resolution = r)
                                }
                            }
                        }
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = hairline)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Frame Rate", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(24, 30, 60).forEach { f ->
                                SegmentedPill("$f fps", store.exportConfig.fps == f, Modifier.weight(1f)) {
                                    store.exportConfig = store.exportConfig.copy(fps = f)
                                }
                            }
                        }
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = hairline)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Quality", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("Balanced", "High", "Master").forEach { q ->
                                SegmentedPill(q, store.exportConfig.quality == q, Modifier.weight(1f)) {
                                    store.exportConfig = store.exportConfig.copy(quality = q)
                                }
                            }
                        }
                    }
                }
            }

            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Estimated size", color = palette.textMuted, fontSize = 12.sp, modifier = Modifier.weight(1f))
                Text(
                    String.format(java.util.Locale.US, "~%.1f MB", VideoExportEngine.estimateSizeMb(proj, store.exportConfig)),
                    color = palette.textPrimary,
                    style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.5.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum")
                )
            }

            Button(
                onClick = {
                    store.activeSheet = EditorSheet.NONE
                    store.exportProgress = 0f
                    store.exportOutputPath = null
                    store.exportActualBytes = 0L
                    store.exportStageLabel = "Preparing timeline…"
                    store.exportStage = ExportStage.RUNNING
                },
                shape = RoundedCornerShape(12.dp),
                elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
            ) {
                Icon(painterResource(ClypraIcons.Export), contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(7.dp))
                Text("Start Export", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            }
        }
    }
}

@Composable
private fun SegmentedPill(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (selected) palette.accentPrimary.copy(alpha = 0.18f) else palette.surfaceCard,
        shape = RoundedCornerShape(9.dp),
        border = if (selected) BorderStroke(1.dp, palette.accentPrimary) else null,
        modifier = modifier
            .height(36.dp)
            .clip(RoundedCornerShape(9.dp))
            .clickable(onClick = onClick)
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                label,
                color = if (selected) palette.accentPrimary else palette.textPrimary.copy(alpha = 0.85f),
                fontSize = 12.sp,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium
            )
        }
    }
}

@Composable
fun ExportProgressAndResultOverlay(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val context = LocalContext.current
    var confirmCancel by remember { mutableStateOf(false) }
    var gallerySavedMsg by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(store.exportStage) {
        if (store.exportStage == ExportStage.RUNNING) {
            gallerySavedMsg = null
            if (store.scenario.exportShouldFail) {
                delay(400L)
                store.exportFailureReason = "Simulated storage/encoder error (debug scenario)."
                store.exportStage = ExportStage.FAILED
                return@LaunchedEffect
            }
            val proj = store.activeProject
            if (proj == null) {
                store.exportFailureReason = "No active project to export."
                store.exportStage = ExportStage.FAILED
                return@LaunchedEffect
            }
            VideoExportEngine.exportProject(
                context = context,
                project = proj,
                config = store.exportConfig,
                onProgress = { p, lbl ->
                    store.exportProgress = p
                    store.exportStageLabel = lbl
                },
                onComplete = { outFile, bytes ->
                    store.exportOutputPath = outFile.absolutePath
                    store.exportActualBytes = bytes
                    store.exportProgress = 1f
                    store.exportStage = ExportStage.COMPLETE
                },
                onFailure = { reason ->
                    store.exportFailureReason = reason
                    store.exportStage = ExportStage.FAILED
                }
            )
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas.copy(alpha = 0.97f))
            // Consume all touches, drags, pinches, and scrolls so nothing leaks to the editor underneath.
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        awaitPointerEvent().changes.forEach { it.consume() }
                    }
                }
            }
            .padding(28.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            when (store.exportStage) {
                ExportStage.RUNNING -> {
                    Box(contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(
                            progress = { store.exportProgress },
                            color = palette.accentPrimary,
                            trackColor = palette.surfaceRaised,
                            strokeWidth = 6.dp,
                            modifier = Modifier.size(96.dp)
                        )
                        Text(
                            "${(store.exportProgress * 100).toInt()}%",
                            color = palette.textPrimary,
                            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 20.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum")
                        )
                    }
                    Text(store.exportStageLabel, color = palette.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    Text("Exporting original media — proxies are never used.", color = palette.textMuted, fontSize = 12.sp)
                    Spacer(Modifier.height(6.dp))
                    OutlinedButton(
                        shape = RoundedCornerShape(10.dp),
                        onClick = {
                            if (store.exportProgress > 0.15f) confirmCancel = true
                            else { VideoExportEngine.cancel(); store.exportStage = ExportStage.IDLE }
                        }
                    ) { Text("Cancel Export") }
                }
                ExportStage.COMPLETE -> {
                    val actualMb = store.exportActualBytes / 1_048_576.0
                    val outFile = store.exportOutputPath?.let { java.io.File(it) }
                    Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = palette.success, modifier = Modifier.size(64.dp))
                    Text("Export Complete", color = palette.textPrimary, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                    Text(
                        String.format(java.util.Locale.US, "%s · %d fps · %.1f MB MP4", store.exportConfig.resolution, store.exportConfig.fps, actualMb),
                        color = palette.textMuted, fontSize = 12.5.sp
                    )
                    gallerySavedMsg?.let { msg ->
                        Text(msg, color = palette.success, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            shape = RoundedCornerShape(12.dp),
                            onClick = {
                                val title = store.activeProject?.name ?: "Clypra Export"
                                if (outFile != null && outFile.exists()) {
                                    PlatformShareHelper.shareVideoFile(context, outFile, title)
                                } else {
                                    PlatformShareHelper.openShareSheet(context, title, "$title (${store.exportConfig.resolution} ${store.exportConfig.fps}fps)")
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                        ) {
                            Icon(Icons.Outlined.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Share MP4", fontWeight = FontWeight.Bold)
                        }
                        if (outFile != null && outFile.exists()) {
                            OutlinedButton(
                                shape = RoundedCornerShape(12.dp),
                                onClick = {
                                    VideoExportEngine.saveToGallery(context, outFile, store.activeProject?.name ?: "Clypra_Export") { ok, msg ->
                                        gallerySavedMsg = msg
                                        if (!ok) store.showToast(msg)
                                    }
                                }
                            ) { Text("Save to Gallery") }
                        }
                    }
                    TextButton(onClick = { store.exportStage = ExportStage.IDLE }) { Text("Done") }
                }
                ExportStage.FAILED -> {
                    Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = palette.danger, modifier = Modifier.size(64.dp))
                    Text("Export Failed", color = palette.textPrimary, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                    Text(store.exportFailureReason, color = palette.textMuted, fontSize = 12.5.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            shape = RoundedCornerShape(12.dp),
                            onClick = {
                                store.scenario = store.scenario.copy(exportShouldFail = false)
                                store.exportConfig = store.exportConfig.copy(resolution = "1080p")
                                store.exportProgress = 0f
                                store.exportStage = ExportStage.RUNNING
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                        ) { Text("Retry at 1080p", fontWeight = FontWeight.Bold) }
                        OutlinedButton(shape = RoundedCornerShape(12.dp), onClick = { store.exportStage = ExportStage.IDLE }) { Text("Close") }
                    }
                }
                ExportStage.IDLE -> Unit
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
                    onClick = { confirmCancel = false; VideoExportEngine.cancel(); store.exportStage = ExportStage.IDLE },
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
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(store.activeSheet, store.scenario.isOnline) {
        if (store.activeSheet == EditorSheet.SEND_TO_DESKTOP) {
            store.transferStage = if (store.scenario.isOnline) TransferStage.SCANNING else TransferStage.OFFLINE
            store.transferProgress = 0f
        }
    }
    LaunchedEffect(store.transferStage) {
        if (store.transferStage == TransferStage.WAITING_APPROVAL) {
            delay(850L)
            store.transferStage = TransferStage.TRANSFERRING
        }
        if (store.transferStage == TransferStage.TRANSFERRING) {
            while (store.transferProgress < 1f) {
                delay(110L)
                store.transferProgress = (store.transferProgress + 0.1f).coerceAtMost(1f)
            }
            store.transferStage = TransferStage.COMPLETE
        }
    }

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
                .padding(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Send to Desktop", color = palette.textPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp)
                    Text("LocalSend v2 · encrypted LAN transfer", color = palette.textMuted, fontSize = 12.sp)
                }
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(16.dp))
                }
            }

            when (store.transferStage) {
                TransferStage.OFFLINE -> {
                    Surface(color = palette.warning.copy(alpha = 0.12f), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Outlined.WifiOff, contentDescription = null, tint = palette.warning, modifier = Modifier.size(20.dp))
                                Spacer(Modifier.width(10.dp))
                                Text("Connect phone and desktop to the same Wi-Fi network.", color = palette.textPrimary, fontSize = 13.sp)
                            }
                            Button(
                                onClick = {
                                    store.scenario = store.scenario.copy(isOnline = true)
                                    store.transferStage = TransferStage.SCANNING
                                },
                                shape = RoundedCornerShape(10.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                            ) { Text("Reconnect & Scan", fontWeight = FontWeight.SemiBold) }
                        }
                    }
                }
                TransferStage.SCANNING, TransferStage.IDLE -> {
                    Surface(color = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(RoundedCornerShape(11.dp))
                                    .background(palette.accentPrimary.copy(alpha = 0.16f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(painterResource(ClypraIcons.LaunchPhoneTransfer), contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(20.dp))
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(store.transferDeviceName, color = palette.textPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                                Text("LAN 192.168.1.42:53317", color = palette.textMuted, style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.sp))
                            }
                            Button(
                                shape = RoundedCornerShape(10.dp),
                                elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                                onClick = { store.transferStage = TransferStage.WAITING_APPROVAL },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                            ) { Text("Send", fontWeight = FontWeight.Bold) }
                        }
                    }
                    Surface(
                        color = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { store.transferStage = TransferStage.WAITING_APPROVAL }
                    ) {
                        Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                            Icon(Icons.Outlined.QrCodeScanner, contentDescription = null, tint = palette.textPrimary, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Pair via QR Code", color = palette.textPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
                TransferStage.WAITING_APPROVAL -> {
                    Surface(color = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(strokeWidth = 2.5.dp, color = palette.accentPrimary, modifier = Modifier.size(22.dp))
                            Spacer(Modifier.width(12.dp))
                            Text("Waiting for approval on ${store.transferDeviceName}…", color = palette.textPrimary, fontSize = 13.sp)
                        }
                    }
                }
                TransferStage.TRANSFERRING -> {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text("Sending project bundle…", color = palette.textPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                            Text(
                                "${(store.transferProgress * 100).toInt()}%",
                                color = palette.accentPrimary,
                                style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.5.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum")
                            )
                        }
                        LinearProgressIndicator(
                            progress = { store.transferProgress },
                            color = palette.accentPrimary,
                            trackColor = palette.surfaceRaised,
                            modifier = Modifier.fillMaxWidth().height(7.dp).clip(CircleShape)
                        )
                    }
                }
                TransferStage.COMPLETE -> {
                    Surface(color = palette.success.copy(alpha = 0.14f), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = palette.success, modifier = Modifier.size(22.dp))
                            Spacer(Modifier.width(10.dp))
                            Text("Sent! Open Clypra Desktop to continue editing.", color = palette.textPrimary, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        }
                    }
                }
                TransferStage.DECLINED -> {
                    Text("Desktop declined the transfer.", color = palette.danger, fontSize = 13.sp)
                }
            }
        }
    }
}
