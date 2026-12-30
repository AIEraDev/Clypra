package com.clypra.mobile.prototype.ui.editor

import android.content.Intent
import android.media.MediaPlayer
import android.widget.VideoView
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.VolumeOff
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Cancel
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Thermostat
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.WorkspacePremium
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusEvent
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import com.clypra.mobile.prototype.BuildConfig
import com.clypra.mobile.prototype.engine.ExportDeviceSnapshot
import com.clypra.mobile.prototype.engine.ExportErrorCode
import com.clypra.mobile.prototype.engine.ExportIssueSeverity
import com.clypra.mobile.prototype.engine.ExportPreflight
import com.clypra.mobile.prototype.engine.ExportPreflightIssue
import com.clypra.mobile.prototype.engine.ExportPreflightReport
import com.clypra.mobile.prototype.engine.ExportSourceProfile
import com.clypra.mobile.prototype.engine.VideoExportEngine
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.ExportConfig
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.platform.PlatformShareHelper
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.ExportStage
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraPalette
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.components.ProjectPosterImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

private enum class ExportFlowPreset(
    val title: String,
    val subtitle: String,
    val resolution: String,
    val fps: Int,
    val quality: String,
    val icon: ImageVector
) {
    DRAFT("Draft", "720p · 30fps", "720p", 30, "Balanced", Icons.Outlined.Bolt),
    SOCIAL("Social", "1080p · 30fps", "1080p", 30, "High", Icons.Outlined.AutoAwesome),
    STUDIO_4K("Studio 4K", "4K · 60fps", "4K", 60, "Master", Icons.Outlined.WorkspacePremium);

    fun matches(c: ExportConfig): Boolean =
        c.resolution == resolution && c.fps == fps && c.quality == quality
}

private fun fmtFlowSec(sec: Double): String {
    val total = sec.toInt().coerceAtLeast(0)
    return String.format(Locale.US, "%02d:%02d", total / 60, total % 60)
}

private fun friendlyFlowLut(raw: String): String = when (raw) {
    "builtin:teal-orange" -> "Teal & Orange"
    "builtin:warm-film" -> "Warm Film"
    "builtin:moody-fade" -> "Moody Fade"
    "builtin:noir" -> "Noir B&W"
    else -> if (raw.lowercase(Locale.US).endsWith(".cube")) File(raw).nameWithoutExtension else raw
}

private fun flowSummaryBadges(project: Project?): List<String> {
    if (project == null) return emptyList()
    val out = mutableListOf<String>()
    (project.clips.firstOrNull { it.kind == ClipKind.FILTER && it.filterPreset != "None" && it.filterPreset.isNotEmpty() }
        ?: project.clips.firstOrNull { it.filterPreset != "None" && it.filterPreset.isNotEmpty() })?.let {
        out.add("LUT: ${friendlyFlowLut(it.filterPreset)}")
    }
    val fxCount = project.clips.count { (it.effectKind != "None" && it.effectKind.isNotEmpty()) || !it.bodyEffectKind.isNullOrBlank() }
    if (fxCount > 0) out.add("FX ($fxCount)")
    val textCount = project.clips.count { it.kind == ClipKind.TEXT }
    if (textCount > 0) out.add("Text ($textCount)")
    val capCount = project.clips.count { it.kind == ClipKind.CAPTION }
    if (capCount > 0) out.add("Captions ($capCount)")
    val kfCount = project.clips.sumOf { it.keyframes.size }
    if (kfCount > 0) out.add("Keyframes ($kfCount)")
    val mutedCount = project.tracks.count { it.muted }
    if (mutedCount > 0) out.add("Muted ($mutedCount)")
    return out
}

/**
 * Flagship 100% Opaque Full-Screen Export Flow (Configure -> Exporting -> Complete / Failed).
 * Zero editor bleed-through, zero hit pass-through, exact 1:1 parity with iOS `ExportFlowView.swift`.
 */
@Composable
fun ExportFlowScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val clipboard = LocalClipboardManager.current
    val proj = store.activeProject

    var device by remember { mutableStateOf(VideoExportEngine.inspectDevice(context, store.effectiveIsOnline)) }
    var sourceProfile by remember { mutableStateOf<ExportSourceProfile?>(null) }
    var confirmCancel by remember { mutableStateOf(false) }
    var startedAtMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var elapsedSec by remember { mutableDoubleStateOf(0.0) }
    var checkPopped by remember { mutableStateOf(false) }
    var gallerySaved by remember { mutableStateOf(false) }
    var gallerySavedMsg by remember { mutableStateOf<String?>(null) }
    var savingToGallery by remember { mutableStateOf(false) }
    var copiedDiagnostics by remember { mutableStateOf(false) }
    var previewMuted by remember { mutableStateOf(true) }

    val effectiveDevice = remember(device, store.scenario.lowBattery, store.effectiveIsOnline) {
        device.copy(
            batteryPercent = if (store.scenario.lowBattery) 11 else device.batteryPercent,
            isCharging = if (store.scenario.lowBattery) false else device.isCharging,
            isOnline = store.effectiveIsOnline
        )
    }
    val unavailableEffects = remember(proj, store.catalogRevision) {
        proj?.let { store.catalogRepo.unavailableAppliedItems(it) }.orEmpty()
    }
    val preflight = remember(proj, store.exportConfig, effectiveDevice, unavailableEffects) {
        ExportPreflight.evaluate(proj, store.exportConfig, effectiveDevice, unavailableEffects)
    }

    LaunchedEffect(Unit) {
        device = VideoExportEngine.inspectDevice(context, store.effectiveIsOnline)
    }
    LaunchedEffect(proj?.id, proj?.clips?.size) {
        sourceProfile = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            VideoExportEngine.inspectSourceProfile(proj)
        }
    }

    LaunchedEffect(proj?.id) {
        if (proj != null && store.exportConfig.customFileName.isBlank()) {
            store.exportConfig = store.exportConfig.copy(
                customFileName = ExportPreflight.sanitizeExportFileName("", proj.name)
            )
        }
    }

    // Intercept hardware Back cleanly across all 4 stages
    BackHandler(enabled = true) {
        when (store.exportStage) {
            ExportStage.RUNNING -> {
                if (store.exportProgress > 0.12f) {
                    confirmCancel = true
                } else {
                    VideoExportEngine.cancel()
                    store.exportStage = ExportStage.IDLE
                    store.exportProgress = 0f
                }
            }
            ExportStage.COMPLETE, ExportStage.FAILED -> {
                store.exportStage = ExportStage.IDLE
                store.isExportPresented = false
            }
            ExportStage.IDLE -> {
                store.isExportPresented = false
            }
        }
    }

    LaunchedEffect(store.exportStage) {
        if (store.exportStage == ExportStage.RUNNING) {
            startedAtMs = System.currentTimeMillis()
            elapsedSec = 0.0
            gallerySaved = false
            gallerySavedMsg = null
            savingToGallery = false
            checkPopped = false
            copiedDiagnostics = false
            previewMuted = true

            if (BuildConfig.DEBUG && store.scenario.exportShouldFail) {
                delay(350L)
                store.exportFailureCode = ExportErrorCode.MUX_OR_INTEGRITY.code
                store.exportFailureReason = "Simulated storage/encoder error (debug scenario)."
                store.exportStage = ExportStage.FAILED
                return@LaunchedEffect
            }
            if (proj == null) {
                store.exportFailureCode = ExportErrorCode.EMPTY_TIMELINE.code
                store.exportFailureReason = "No active project to export."
                store.exportStage = ExportStage.FAILED
                return@LaunchedEffect
            }
            VideoExportEngine.exportProject(
                context = context,
                project = proj,
                config = store.exportConfig,
                isOnline = store.effectiveIsOnline,
                unavailableEffects = store.catalogRepo.unavailableAppliedItems(proj),
                onProgress = { p, lbl ->
                    store.exportProgress = p
                    store.exportStageLabel = lbl
                },
                onComplete = { outFile, bytes ->
                    store.exportElapsedSec = ((System.currentTimeMillis() - startedAtMs) / 1000.0).coerceAtLeast(0.1)
                    store.exportOutputPath = outFile.absolutePath
                    store.exportActualBytes = bytes
                    store.exportProgress = 1f
                    store.exportStage = ExportStage.COMPLETE
                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                    savingToGallery = true
                    VideoExportEngine.saveToGallery(context, outFile, outFile.nameWithoutExtension) { ok, msg ->
                        savingToGallery = false
                        gallerySaved = ok
                        gallerySavedMsg = msg
                    }
                },
                onFailure = { reason ->
                    store.exportFailureCode = ExportErrorCode.UNKNOWN.code
                    store.exportFailureReason = reason
                    store.exportStage = ExportStage.FAILED
                },
                onFailureWithCode = { code, reason ->
                    store.exportFailureCode = code.code
                    store.exportFailureReason = reason
                    store.exportStage = ExportStage.FAILED
                }
            )
        } else if (store.exportStage == ExportStage.COMPLETE) {
            delay(40L)
            checkPopped = true
        }
    }

    LaunchedEffect(store.exportStage, startedAtMs) {
        while (store.exportStage == ExportStage.RUNNING) {
            elapsedSec = ((System.currentTimeMillis() - startedAtMs) / 1000.0).coerceAtLeast(0.0)
            delay(250L)
        }
    }

    val accentGlow = when (store.exportStage) {
        ExportStage.COMPLETE -> palette.success
        ExportStage.FAILED -> palette.danger
        ExportStage.RUNNING -> palette.accentPrimary
        ExportStage.IDLE -> proj?.clips?.firstOrNull()?.let { Color(it.colorSeedHex) } ?: Color(0xFF2B4C7E)
    }

    // 100% SOLID OPAQUE studio backdrop + sibling pointer barrier:
    // Placing the barrier BEHIND AnimatedContent stops hit leaks to the Editor underneath
    // WITHOUT swallowing verticalScroll / clickable events inside the Export sheet.
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
    ) {
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(
                    Brush.radialGradient(
                        colors = listOf(accentGlow.copy(alpha = if (isDark) 0.14f else 0.08f), Color.Transparent),
                        radius = 900f
                    )
                )
                .pointerInput(Unit) {
                    awaitPointerEventScope {
                        while (true) {
                            awaitPointerEvent().changes.forEach { it.consume() }
                        }
                    }
                }
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
        ) {
        AnimatedContent(
            targetState = store.exportStage,
            transitionSpec = { fadeIn(tween(220)) togetherWith fadeOut(tween(180)) },
            label = "export_flow_stage"
        ) { stage ->
            when (stage) {
                ExportStage.IDLE -> ExportConfigureStage(
                    store = store,
                    proj = proj,
                    effectiveDevice = effectiveDevice,
                    sourceProfile = sourceProfile,
                    preflight = preflight,
                    palette = palette,
                    onClose = { store.isExportPresented = false },
                    onStart = {
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        store.exportProgress = 0f
                        store.exportOutputPath = null
                        store.exportActualBytes = 0L
                        store.exportElapsedSec = 0.0
                        store.exportStageLabel = "Running pre-flight checks…"
                        store.exportStage = ExportStage.RUNNING
                    }
                )

                ExportStage.RUNNING -> ExportRunningStage(
                    store = store,
                    proj = proj,
                    effectiveDevice = effectiveDevice,
                    elapsedSec = elapsedSec,
                    palette = palette,
                    onCancelClick = {
                        if (store.exportProgress > 0.12f) confirmCancel = true
                        else {
                            VideoExportEngine.cancel()
                            store.exportStage = ExportStage.IDLE
                            store.exportProgress = 0f
                        }
                    }
                )

                ExportStage.COMPLETE -> ExportCompleteStage(
                    store = store,
                    proj = proj,
                    palette = palette,
                    checkPopped = checkPopped,
                    previewMuted = previewMuted,
                    onToggleMute = { previewMuted = !previewMuted },
                    savingToGallery = savingToGallery,
                    gallerySaved = gallerySaved,
                    gallerySavedMsg = gallerySavedMsg,
                    onRetrySave = { outFile ->
                        savingToGallery = true
                        VideoExportEngine.saveToGallery(context, outFile, outFile.nameWithoutExtension) { ok, retryMsg ->
                            savingToGallery = false
                            gallerySaved = ok
                            gallerySavedMsg = retryMsg
                        }
                    },
                    onShare = { outFile ->
                        val title = proj?.name ?: "Clypra Export"
                        PlatformShareHelper.shareVideoFile(context, outFile, title)
                    },
                    onSendDesktop = {
                        store.preferredSendMode = "export"
                        store.exportStage = ExportStage.IDLE
                        store.isExportPresented = false
                        store.activeSheet = EditorSheet.SEND_TO_DESKTOP
                    },
                    onNewExport = { store.exportStage = ExportStage.IDLE },
                    onDone = {
                        store.exportStage = ExportStage.IDLE
                        store.isExportPresented = false
                    }
                )

                ExportStage.FAILED -> ExportFailedStage(
                    store = store,
                    proj = proj,
                    effectiveDevice = effectiveDevice,
                    palette = palette,
                    copiedDiagnostics = copiedDiagnostics,
                    onCopyDiagnostics = { code ->
                        val text = ExportPreflight.scrubbedDiagnostics(
                            project = proj,
                            config = store.exportConfig,
                            code = code,
                            detail = store.exportFailureReason,
                            device = effectiveDevice
                        )
                        clipboard.setText(AnnotatedString(text))
                        copiedDiagnostics = true
                    },
                    onRecover = { code ->
                        copiedDiagnostics = false
                        store.scenario = store.scenario.copy(exportShouldFail = false)
                        when (code) {
                            ExportErrorCode.LOW_DISK_SPACE -> {
                                store.exportConfig = store.exportConfig.copy(resolution = "720p", quality = "Balanced")
                            }
                            ExportErrorCode.UNSUPPORTED_CODEC -> {
                                store.exportConfig = store.exportConfig.copy(resolution = "1080p", fps = 30, codec = "h264")
                            }
                            ExportErrorCode.MISSING_MEDIA, ExportErrorCode.EMPTY_TIMELINE -> {
                                store.exportStage = ExportStage.IDLE
                                store.isExportPresented = false
                                return@ExportFailedStage
                            }
                            else -> Unit
                        }
                        store.exportProgress = 0f
                        store.exportStage = ExportStage.RUNNING
                    },
                    onAdjustSettings = { store.exportStage = ExportStage.IDLE },
                    onClose = {
                        store.exportStage = ExportStage.IDLE
                        store.isExportPresented = false
                    }
                )
            }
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
                    onClick = {
                        confirmCancel = false
                        VideoExportEngine.cancel()
                        store.exportStage = ExportStage.IDLE
                        store.exportProgress = 0f
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = palette.onDanger)
                ) { Text("Stop Export") }
            },
            dismissButton = { TextButton(onClick = { confirmCancel = false }) { Text("Keep Exporting") } }
        )
    }
}

@Composable
private fun ExportConfigureStage(
    store: PrototypeStore,
    proj: Project?,
    effectiveDevice: ExportDeviceSnapshot,
    sourceProfile: ExportSourceProfile?,
    preflight: ExportPreflightReport,
    palette: ClypraPalette,
    onClose: () -> Unit,
    onStart: () -> Unit
) {
    val haptic = LocalHapticFeedback.current
    val focusManager = LocalFocusManager.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault
    val (outW, outH) = VideoExportEngine.resolveRenderSize(proj?.aspectRatio ?: store.defaultAspect, store.exportConfig.resolution)
    val targetMbps = ExportPreflight.targetVideoBitrateMbps(store.exportConfig)
    val estMb = preflight.estimatedBytes / 1_048_576.0
    val codecLabel = if (store.exportConfig.codec.lowercase(Locale.US) == "hevc") "HEVC" else "H.264"
    val badges = remember(proj) { flowSummaryBadges(proj) }

    Column(Modifier.fillMaxSize()) {
        // Top Navigation Bar
        Row(
            Modifier
                .fillMaxWidth()
                .background(palette.bgCanvas)
                .height(58.dp)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(palette.surfaceRaised)
                    .clickable(onClick = onClose),
                contentAlignment = Alignment.Center
            ) {
                Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(15.dp))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Export", color = palette.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.3).sp)
                    Surface(color = palette.accentPrimary.copy(alpha = 0.14f), shape = CircleShape) {
                        Text(
                            "MP4 · $codecLabel",
                            color = palette.accentPrimary,
                            fontSize = 9.5.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.5.dp)
                        )
                    }
                }
                Text(
                    String.format(Locale.US, "%d×%d · %d fps · %.1f Mbps", outW, outH, store.exportConfig.fps, targetMbps),
                    color = palette.textMuted,
                    fontSize = 11.sp
                )
            }
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(0.7.dp, hairline)
            ) {
                Text(
                    String.format(Locale.US, "~%.1f MB", estMb),
                    color = palette.textPrimary,
                    style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                )
            }
        }

        // Scrollable Body
        val configScrollState = rememberScrollState()
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(configScrollState)
                .padding(horizontal = 16.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (proj != null) {
                val (frameW, frameH) = when (proj.aspectRatio) {
                    "9:16" -> 108.dp to 192.dp
                    "4:5" -> 144.dp to 180.dp
                    "1:1" -> 156.dp to 156.dp
                    "21:9" -> 252.dp to 108.dp
                    else -> 240.dp to 135.dp // 16:9
                }
                val liveCtx = LocalContext.current
                var liveBmp by remember(proj.id) { mutableStateOf<android.graphics.Bitmap?>(null) }
                LaunchedEffect(proj.id, proj.aspectRatio, proj.clips.size, store.playheadSec, store.thumbnailVersion, store.catalogRevision) {
                    com.clypra.mobile.prototype.ui.components.ProjectThumbnailService.renderLiveSnapshot(
                        context = liveCtx,
                        project = proj,
                        timeSec = store.playheadSec
                    ) { bmp ->
                        if (bmp != null) liveBmp = bmp
                    }
                }

                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(palette.bgPreview)
                            .border(0.7.dp, hairline, RoundedCornerShape(16.dp))
                            .padding(vertical = 14.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.Center)
                                .size(frameW, frameH)
                                .shadow(12.dp, RoundedCornerShape(11.dp))
                                .clip(RoundedCornerShape(11.dp))
                                .background(Color(0xFF0A0D12))
                                .border(0.8.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(11.dp))
                        ) {
                            val bmp = liveBmp
                            if (bmp != null) {
                                Image(
                                    bitmap = bmp.asImageBitmap(),
                                    contentDescription = proj.name,
                                    contentScale = ContentScale.Fit,
                                    modifier = Modifier.fillMaxSize()
                                )
                            } else {
                                ProjectPosterImage(store = store, project = proj, modifier = Modifier.fillMaxSize(), showPlayFallback = true)
                            }
                        }
                        Surface(
                            color = Color.Black.copy(alpha = 0.68f),
                            shape = CircleShape,
                            modifier = Modifier
                                .align(Alignment.BottomEnd)
                                .padding(end = 10.dp)
                        ) {
                            Text(
                                store.formatTimecode(proj.totalDurationSec),
                                color = Color.White,
                                style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 10.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                            )
                        }
                    }

                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(proj.name, color = palette.textPrimary, fontSize = 14.5.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Icon(Icons.Outlined.VerifiedUser, contentDescription = null, tint = palette.success, modifier = Modifier.size(12.dp))
                            Text("Originals only", color = palette.success, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    if (badges.isNotEmpty()) {
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Surface(color = palette.surfaceCard, shape = CircleShape) {
                                Text(
                                    "${proj.aspectRatio} · ${proj.clips.size} clip${if (proj.clips.size == 1) "" else "s"}",
                                    color = palette.textMuted, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                )
                            }
                            badges.forEach { b ->
                                Surface(color = palette.surfaceRaised, shape = CircleShape) {
                                    Text(
                                        b,
                                        color = palette.textPrimary.copy(alpha = 0.9f), fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Live Pre-Flight Readiness Strip
            PreflightReadinessStrip(preflight, palette)

            // Source-Aware Best Quality Recommendation & Upscale Warning
            val rec = remember(sourceProfile, effectiveDevice) { ExportPreflight.recommend(sourceProfile, effectiveDevice) }
            val upscaleWarn = remember(store.exportConfig, sourceProfile) { ExportPreflight.upscaleWarning(store.exportConfig, sourceProfile) }
            if (upscaleWarn != null) {
                Surface(
                    color = palette.warning.copy(alpha = 0.10f),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(0.7.dp, palette.warning.copy(alpha = 0.32f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(11.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(Icons.Outlined.AutoAwesome, contentDescription = null, tint = palette.warning, modifier = Modifier.size(15.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("Recommended: ${rec.resolution} · ${rec.fps}fps", color = palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Text(upscaleWarn, color = palette.textMuted, fontSize = 10.5.sp)
                        }
                        Surface(
                            color = palette.accentPrimary,
                            shape = CircleShape,
                            modifier = Modifier.clip(CircleShape).clickable {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                store.exportConfig = store.exportConfig.copy(
                                    resolution = rec.resolution,
                                    fps = rec.fps,
                                    quality = rec.quality
                                )
                            }
                        ) {
                            Text("Use ${rec.resolution}", color = palette.accentOnPrimary, fontSize = 11.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp))
                        }
                    }
                }
            } else if (sourceProfile != null && sourceProfile.maxShortSidePx > 0) {
                val matchesRec = store.exportConfig.resolution == rec.resolution && store.exportConfig.fps == rec.fps
                Surface(
                    color = palette.accentPrimary.copy(alpha = 0.10f),
                    shape = RoundedCornerShape(11.dp),
                    border = BorderStroke(0.7.dp, palette.accentPrimary.copy(alpha = 0.24f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Outlined.AutoAwesome, contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(13.dp))
                        Text(
                            if (matchesRec) "Best match for ${sourceProfile.displayLabel} source"
                            else "Recommended: ${rec.resolution} · ${rec.fps}fps (${sourceProfile.displayLabel})",
                            color = palette.textPrimary.copy(alpha = 0.9f),
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.weight(1f)
                        )
                        if (!matchesRec) {
                            Text(
                                "Use ${rec.resolution}",
                                color = palette.accentPrimary,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.clickable {
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    store.exportConfig = store.exportConfig.copy(
                                        resolution = rec.resolution,
                                        fps = rec.fps,
                                        quality = rec.quality
                                    )
                                }
                            )
                        }
                    }
                }
            }

            // Quick Presets
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                Text("Quick Preset", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 2.dp))
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 5.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    ExportFlowPreset.entries.forEach { preset ->
                        val active = preset.matches(store.exportConfig)
                        val isBest = preset.resolution == rec.resolution && (preset != ExportFlowPreset.STUDIO_4K || rec.fps >= 50)
                        val disabled4k60 = preset == ExportFlowPreset.STUDIO_4K && !effectiveDevice.supports4k60
                        Box(modifier = Modifier.weight(1f)) {
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceCard,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(if (active) 1.3.dp else 0.7.dp, if (active) palette.accentPrimary else hairline),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable(enabled = !disabled4k60) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        store.exportConfig = store.exportConfig.copy(
                                            resolution = preset.resolution,
                                            fps = preset.fps,
                                            quality = preset.quality
                                        )
                                    }
                            ) {
                                Column(
                                    modifier = Modifier
                                        .padding(horizontal = 10.dp, vertical = 10.dp),
                                    verticalArrangement = Arrangement.spacedBy(3.dp)
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Icon(preset.icon, contentDescription = null, tint = (if (active) palette.accentPrimary else palette.textPrimary).copy(alpha = if (disabled4k60) 0.45f else 1f), modifier = Modifier.size(11.dp))
                                        Text(preset.title, color = (if (active) palette.accentPrimary else palette.textPrimary).copy(alpha = if (disabled4k60) 0.45f else 1f), fontSize = 11.5.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    Text(
                                        if (disabled4k60) "1080p Max" else preset.subtitle,
                                        color = (if (active) palette.accentPrimary.copy(alpha = 0.85f) else palette.textMuted).copy(alpha = if (disabled4k60) 0.55f else 1f),
                                        fontSize = 10.sp, fontWeight = FontWeight.Medium, maxLines = 1
                                    )
                                }
                            }
                            if (isBest && !disabled4k60) {
                                Surface(
                                    color = palette.accentPrimary,
                                    shape = CircleShape,
                                    border = BorderStroke(1.5.dp, palette.bgCanvas),
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .offset(x = (-6).dp, y = (-8).dp)
                                ) {
                                    Text(
                                        "Best",
                                        color = palette.accentOnPrimary,
                                        fontSize = 8.5.sp,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.5.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Detailed Encoding Settings Card
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(15.dp),
                border = BorderStroke(0.7.dp, hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    FlowSegmentedRow(
                        title = "Resolution",
                        options = listOf(
                            "720p" to if (rec.resolution == "720p") "HD · Best" else "HD · Small",
                            "1080p" to if (rec.resolution == "1080p") "FHD · Best" else "FHD · Standard",
                            "4K" to if (rec.resolution == "4K") "UHD · Best" else "UHD · Crisp"
                        ),
                        selected = store.exportConfig.resolution,
                        palette = palette
                    ) { v ->
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        store.exportConfig = store.exportConfig.copy(resolution = v)
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = hairline)
                    FlowSegmentedRow(
                        title = "Frame Rate",
                        options = listOf("24 fps" to "Cinema", "30 fps" to "Standard", "60 fps" to "Smooth"),
                        selected = "${store.exportConfig.fps} fps",
                        palette = palette
                    ) { v ->
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        store.exportConfig = store.exportConfig.copy(fps = v.substringBefore(" ").toIntOrNull() ?: 30)
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = hairline)
                    FlowSegmentedRow(
                        title = "Quality (Target Bitrate)",
                        options = listOf("Balanced" to "Compact", "High" to "Sharp", "Master" to "Maximum"),
                        selected = store.exportConfig.quality,
                        palette = palette
                    ) { v ->
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        store.exportConfig = store.exportConfig.copy(quality = v)
                    }
                    if (effectiveDevice.supportsHevc) {
                        HorizontalDivider(thickness = 0.5.dp, color = hairline)
                        FlowSegmentedRow(
                            title = "Codec",
                            options = listOf("H.264" to "Best compat", "HEVC" to "Smaller file"),
                            selected = if (store.exportConfig.codec.lowercase(Locale.US) == "hevc") "HEVC" else "H.264",
                            palette = palette
                        ) { v ->
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            store.exportConfig = store.exportConfig.copy(codec = if (v == "HEVC") "hevc" else "h264")
                        }
                    }
                }
            }

            // File Name Card
            val fileNameScope = rememberCoroutineScope()
            val resolvedFileName = ExportPreflight.sanitizeExportFileName(
                store.exportConfig.customFileName,
                proj?.name ?: "Clypra_Export"
            )
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(0.7.dp, hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(horizontal = 13.dp, vertical = 11.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Outlined.Edit, contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(14.dp))
                        Text("File Name", color = palette.textPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.weight(1f))
                        Text(
                            "Saves as $resolvedFileName.mp4",
                            color = palette.textMuted,
                            fontSize = 10.5.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.surfaceRaised)
                            .border(0.6.dp, hairline, RoundedCornerShape(10.dp))
                            .padding(horizontal = 11.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        BasicTextField(
                            value = store.exportConfig.customFileName,
                            onValueChange = { next ->
                                store.exportConfig = store.exportConfig.copy(customFileName = next.take(64))
                            },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { focusManager.clearFocus() }),
                            textStyle = TextStyle(
                                color = palette.textPrimary,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium
                            ),
                            cursorBrush = SolidColor(palette.accentPrimary),
                            modifier = Modifier
                                .weight(1f)
                                .onFocusEvent { st ->
                                    if (st.isFocused) {
                                        fileNameScope.launch {
                                            delay(260L)
                                            configScrollState.animateScrollTo(configScrollState.maxValue)
                                        }
                                    }
                                },
                            decorationBox = { inner ->
                                Box(contentAlignment = Alignment.CenterStart) {
                                    if (store.exportConfig.customFileName.isEmpty()) {
                                        Text(
                                            ExportPreflight.sanitizeExportFileName("", proj?.name ?: "Clypra_Export"),
                                            color = palette.textMuted,
                                            fontSize = 13.sp
                                        )
                                    }
                                    inner()
                                }
                            }
                        )
                        if (store.exportConfig.customFileName.isNotEmpty()) {
                            Icon(
                                Icons.Outlined.Cancel,
                                contentDescription = "Clear file name",
                                tint = palette.textMuted,
                                modifier = Modifier
                                    .size(16.dp)
                                    .clickable {
                                        store.exportConfig = store.exportConfig.copy(customFileName = "")
                                    }
                            )
                        }
                        Surface(
                            color = palette.bgCanvas.copy(alpha = 0.7f),
                            shape = RoundedCornerShape(6.dp)
                        ) {
                            Text(
                                ".mp4",
                                color = palette.textMuted,
                                fontSize = 10.5.sp,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                            )
                        }
                    }
                }
            }

            // Auto-Save Destination Row
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(0.7.dp, hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 13.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(11.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .background(palette.success.copy(alpha = 0.14f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Outlined.Folder, contentDescription = null, tint = palette.success, modifier = Modifier.size(16.dp))
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("Auto-save to Movies / Clypra", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            if (effectiveDevice.freeBytes >= 0L) "${ExportPreflight.formatBytes(effectiveDevice.freeBytes)} available on device"
                            else "Saved automatically when export finishes",
                            color = palette.textMuted, fontSize = 11.sp
                        )
                    }
                    Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = palette.success, modifier = Modifier.size(18.dp))
                }
            }

            Spacer(Modifier.height(10.dp))
        }

        // Sticky Solid Opaque Footer CTA
        HorizontalDivider(thickness = 0.6.dp, color = hairline)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(palette.bgCanvas)
                .padding(horizontal = 16.dp, vertical = 12.dp)
        ) {
            Button(
                onClick = { if (preflight.canExport) onStart() },
                enabled = preflight.canExport,
                shape = RoundedCornerShape(14.dp),
                elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = palette.accentPrimary,
                    contentColor = palette.accentOnPrimary,
                    disabledContainerColor = palette.textMuted.copy(alpha = 0.35f),
                    disabledContentColor = palette.textPrimary.copy(alpha = 0.6f)
                ),
                modifier = Modifier.fillMaxWidth().height(52.dp)
            ) {
                Icon(painterResource(ClypraIcons.Export), contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(8.dp))
                Text(
                    if (preflight.canExport) "Export Video" else (preflight.blockers.firstOrNull()?.title ?: "Cannot Export"),
                    fontWeight = FontWeight.Bold, fontSize = 15.sp
                )
                if (preflight.canExport) {
                    Spacer(Modifier.weight(1f))
                    Surface(color = palette.accentOnPrimary.copy(alpha = 0.18f), shape = CircleShape) {
                        Text(
                            String.format(Locale.US, "~%.1f MB", estMb),
                            color = palette.accentOnPrimary,
                            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PreflightReadinessStrip(report: ExportPreflightReport, palette: ClypraPalette) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (report.isClean) {
            Surface(
                color = palette.success.copy(alpha = 0.10f),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(0.7.dp, palette.success.copy(alpha = 0.28f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(9.dp)
                ) {
                    Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = palette.success, modifier = Modifier.size(15.dp))
                    Text(
                        "Ready · ${report.verifiedAssetCount} asset${if (report.verifiedAssetCount == 1) "" else "s"} verified",
                        color = palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f)
                    )
                    if (report.freeBytes >= 0L) {
                        Text(
                            "${ExportPreflight.formatBytes(report.freeBytes)} free",
                            color = palette.success,
                            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum")
                        )
                    }
                }
            }
        } else {
            report.blockers.forEach { issue ->
                FlowIssueBanner(issue, palette.danger, Icons.Outlined.Cancel, palette)
            }
            report.warnings.forEach { issue ->
                FlowIssueBanner(issue, palette.warning, Icons.Outlined.WarningAmber, palette)
            }
        }
    }
}

@Composable
private fun FlowIssueBanner(issue: ExportPreflightIssue, tint: Color, icon: ImageVector, palette: ClypraPalette) {
    Surface(
        color = tint.copy(alpha = 0.10f),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(0.7.dp, tint.copy(alpha = 0.32f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.padding(11.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(15.dp).padding(top = 1.dp))
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(issue.title, color = palette.textPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
                    if (issue.severity == ExportIssueSeverity.BLOCK) {
                        Surface(color = tint.copy(alpha = 0.14f), shape = CircleShape) {
                            Text(issue.code.code, color = tint, fontFamily = FontFamily.Monospace, fontSize = 9.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.5.dp))
                        }
                    }
                }
                Text(issue.detail, color = palette.textMuted, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun ExportRunningStage(
    store: PrototypeStore,
    proj: Project?,
    effectiveDevice: ExportDeviceSnapshot,
    elapsedSec: Double,
    palette: ClypraPalette,
    onCancelClick: () -> Unit
) {
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault
    val (outW, outH) = VideoExportEngine.resolveRenderSize(proj?.aspectRatio ?: store.defaultAspect, store.exportConfig.resolution)
    val codecLabel = if (store.exportConfig.codec.lowercase(Locale.US) == "hevc") "HEVC" else "H.264"
    val totalDur = (proj?.totalDurationSec ?: 1.0).coerceAtLeast(0.5)
    val smoothProgress by animateFloatAsState(store.exportProgress.coerceIn(0.02f, 1f), tween(220), label = "flow_prog")

    val etaText = if (store.exportProgress >= 0.10f && elapsedSec >= 0.8) {
        val totalEst = elapsedSec / store.exportProgress.coerceAtLeast(0.05f)
        "~${fmtFlowSec((totalEst - elapsedSec).coerceAtLeast(0.0))}"
    } else "--:--"
    val speedText = if (store.exportProgress >= 0.12f && elapsedSec >= 1.0) {
        String.format(Locale.US, "%.1f×", (totalDur * store.exportProgress) / elapsedSec)
    } else "—"
    val step = when {
        store.exportProgress >= 0.96f -> 3
        store.exportProgress >= 0.08f -> 2
        store.exportProgress >= 0.04f -> 1
        else -> 0
    }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().height(54.dp).padding(horizontal = 20.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(proj?.name ?: "Exporting", color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text("${store.exportConfig.resolution} · ${store.exportConfig.fps}fps · $codecLabel", color = palette.textMuted, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold)
        }

        Spacer(Modifier.weight(1f))

        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(24.dp)
        ) {
            Box(Modifier.size(184.dp), contentAlignment = Alignment.Center) {
                val accentSoft = palette.accentSoft
                val accentPrimary = palette.accentPrimary
                val trackColor = palette.surfaceRaised
                Canvas(Modifier.size(170.dp)) {
                    drawCircle(accentPrimary.copy(alpha = 0.09f), style = Stroke(20.dp.toPx()))
                    drawCircle(trackColor, style = Stroke(9.dp.toPx()))
                    drawArc(
                        brush = Brush.sweepGradient(listOf(accentSoft, accentPrimary, accentSoft)),
                        startAngle = -90f,
                        sweepAngle = smoothProgress * 360f,
                        useCenter = false,
                        style = Stroke(9.dp.toPx(), cap = StrokeCap.Round)
                    )
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        "${(store.exportProgress * 100).toInt()}%",
                        color = palette.textPrimary,
                        style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 38.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum")
                    )
                    Text(
                        store.exportStageLabel,
                        color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.Medium,
                        textAlign = TextAlign.Center, maxLines = 2, modifier = Modifier.padding(horizontal = 24.dp)
                    )
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                FlowStepChip("Preflight", active = step == 0, done = step > 0, palette = palette)
                FlowStepChip("Audio", active = step == 1, done = step > 1, palette = palette)
                FlowStepChip("Render", active = step == 2, done = step > 2, palette = palette)
                FlowStepChip("Verify", active = step == 3, done = false, palette = palette)
            }

            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(15.dp),
                border = BorderStroke(0.7.dp, hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(Modifier.padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    FlowMetricCell("Elapsed", fmtFlowSec(elapsedSec), Modifier.weight(1f))
                    Box(Modifier.width(0.7.dp).height(28.dp).background(hairline))
                    FlowMetricCell("Remaining", etaText, Modifier.weight(1f))
                    Box(Modifier.width(0.7.dp).height(28.dp).background(hairline))
                    FlowMetricCell("Output", "${outW}×${outH}", Modifier.weight(1f))
                    Box(Modifier.width(0.7.dp).height(28.dp).background(hairline))
                    FlowMetricCell("Speed", speedText, Modifier.weight(1f))
                }
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(palette.success))
                    Text("Original media · Screen staying awake", color = palette.textMuted, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                }
                if (effectiveDevice.isThermalThrottled) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(Icons.Outlined.Thermostat, contentDescription = null, tint = palette.warning, modifier = Modifier.size(13.dp))
                        Text("Device warm · Speed may reduce briefly", color = palette.warning, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
        }

        Spacer(Modifier.weight(1f))

        Surface(
            color = palette.surfaceCard,
            shape = RoundedCornerShape(13.dp),
            border = BorderStroke(0.8.dp, hairline),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 20.dp)
                .height(48.dp)
                .clip(RoundedCornerShape(13.dp))
                .clickable(onClick = onCancelClick)
        ) {
            Box(contentAlignment = Alignment.Center) {
                Text("Cancel Export", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun ExportCompleteStage(
    store: PrototypeStore,
    proj: Project?,
    palette: ClypraPalette,
    checkPopped: Boolean,
    previewMuted: Boolean,
    onToggleMute: () -> Unit,
    savingToGallery: Boolean,
    gallerySaved: Boolean,
    gallerySavedMsg: String?,
    onRetrySave: (File) -> Unit,
    onShare: (File) -> Unit,
    onSendDesktop: () -> Unit,
    onNewExport: () -> Unit,
    onDone: () -> Unit
) {
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault
    val (outW, outH) = VideoExportEngine.resolveRenderSize(proj?.aspectRatio ?: store.defaultAspect, store.exportConfig.resolution)
    val actualMb = store.exportActualBytes / 1_048_576.0
    val codecLabel = if (store.exportConfig.codec.lowercase(Locale.US) == "hevc") "HEVC" else "H.264"
    val outFile = store.exportOutputPath?.let { File(it) }?.takeIf { it.exists() }
    val checkScale by animateFloatAsState(
        if (checkPopped) 1f else 0.45f,
        spring(Spring.DampingRatioMediumBouncy, Spring.StiffnessMediumLow),
        label = "complete_check"
    )

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().height(54.dp).padding(horizontal = 18.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Export Complete", color = palette.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            Text("Done", color = palette.accentPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold, modifier = Modifier.clickable(onClick = onDone))
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            if (outFile != null) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(240.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(Color.Black)
                        .border(0.8.dp, hairline, RoundedCornerShape(16.dp))
                ) {
                    var playerRef by remember { mutableStateOf<MediaPlayer?>(null) }
                    LaunchedEffect(previewMuted, playerRef) {
                        val v = if (previewMuted) 0f else 1f
                        runCatching { playerRef?.setVolume(v, v) }
                    }
                    AndroidView(
                        factory = { ctx ->
                            VideoView(ctx).apply {
                                setVideoURI(android.net.Uri.fromFile(outFile))
                                setOnPreparedListener { mp ->
                                    mp.isLooping = true
                                    val vol = if (previewMuted) 0f else 1f
                                    mp.setVolume(vol, vol)
                                    playerRef = mp
                                    start()
                                }
                            }
                        },
                        modifier = Modifier.fillMaxSize()
                    )
                    DisposableEffect(Unit) {
                        onDispose { playerRef = null }
                    }
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(10.dp)
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.64f))
                            .clickable(onClick = onToggleMute),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            if (previewMuted) Icons.AutoMirrored.Outlined.VolumeOff else Icons.AutoMirrored.Outlined.VolumeUp,
                            contentDescription = if (previewMuted) "Unmute preview" else "Mute preview",
                            tint = Color.White,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(
                        Icons.Outlined.CheckCircle,
                        contentDescription = null,
                        tint = palette.success,
                        modifier = Modifier.size(24.dp).scale(checkScale)
                    )
                    Text(outFile?.name ?: proj?.name ?: "Clypra Export", color = palette.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }

                if (savingToGallery) {
                    Surface(color = palette.accentPrimary.copy(alpha = 0.14f), shape = CircleShape) {
                        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            CircularProgressIndicator(color = palette.accentPrimary, strokeWidth = 1.8.dp, modifier = Modifier.size(12.dp))
                            Text("Saving to Movies / Clypra…", color = palette.accentPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                } else gallerySavedMsg?.let { msg ->
                    val tone = if (gallerySaved) palette.success else palette.warning
                    Surface(color = tone.copy(alpha = 0.14f), shape = CircleShape) {
                        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(if (gallerySaved) Icons.Outlined.CheckCircle else Icons.Outlined.ErrorOutline, contentDescription = null, tint = tone, modifier = Modifier.size(13.dp))
                            Text(msg, color = tone, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                            if (!gallerySaved && outFile != null) {
                                Text("Retry", color = palette.accentPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.Bold, modifier = Modifier.clickable { onRetrySave(outFile) })
                            }
                        }
                    }
                }
            }

            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(15.dp),
                border = BorderStroke(0.7.dp, hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        FlowMetricCell("Resolution", "${outW}×${outH}", Modifier.weight(1f))
                        Box(Modifier.width(0.7.dp).height(28.dp).background(hairline))
                        FlowMetricCell("Frame Rate", "${store.exportConfig.fps} fps", Modifier.weight(1f))
                        Box(Modifier.width(0.7.dp).height(28.dp).background(hairline))
                        FlowMetricCell("Codec", codecLabel, Modifier.weight(1f))
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = hairline)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        FlowMetricCell("Duration", store.formatTimecode(proj?.totalDurationSec ?: 0.0), Modifier.weight(1f))
                        Box(Modifier.width(0.7.dp).height(28.dp).background(hairline))
                        FlowMetricCell("File Size", String.format(Locale.US, "%.1f MB", actualMb), Modifier.weight(1f))
                        Box(Modifier.width(0.7.dp).height(28.dp).background(hairline))
                        FlowMetricCell("Render Time", fmtFlowSec(store.exportElapsedSec), Modifier.weight(1f))
                    }
                }
            }
        }

        HorizontalDivider(thickness = 0.6.dp, color = hairline)
        Column(
            modifier = Modifier.fillMaxWidth().background(palette.bgCanvas).padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Button(
                onClick = { if (outFile != null) onShare(outFile) },
                enabled = outFile != null,
                shape = RoundedCornerShape(14.dp),
                elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                modifier = Modifier.fillMaxWidth().height(50.dp)
            ) {
                Icon(Icons.Outlined.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(8.dp))
                Text("Share MP4", fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Surface(
                    color = palette.surfaceCard,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(0.7.dp, hairline),
                    modifier = Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(12.dp)).clickable(onClick = onSendDesktop)
                ) {
                    Row(horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        Icon(painterResource(ClypraIcons.LaunchPhoneTransfer), contentDescription = null, tint = palette.textPrimary, modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Send to Desktop", color = palette.textPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                Surface(
                    color = palette.surfaceCard,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(0.7.dp, hairline),
                    modifier = Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(12.dp)).clickable(onClick = onNewExport)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Text("New Export", color = palette.textPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
private fun ExportFailedStage(
    store: PrototypeStore,
    proj: Project?,
    effectiveDevice: ExportDeviceSnapshot,
    palette: ClypraPalette,
    copiedDiagnostics: Boolean,
    onCopyDiagnostics: (ExportErrorCode) -> Unit,
    onRecover: (ExportErrorCode) -> Unit,
    onAdjustSettings: () -> Unit,
    onClose: () -> Unit
) {
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault
    val code = ExportErrorCode.fromCode(store.exportFailureCode)

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().height(54.dp).padding(horizontal = 18.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("Export Failed", color = palette.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            Box(
                modifier = Modifier.size(34.dp).clip(CircleShape).background(palette.surfaceRaised).clickable(onClick = onClose),
                contentAlignment = Alignment.Center
            ) {
                Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(15.dp))
            }
        }

        Spacer(Modifier.weight(1f))

        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Box(
                modifier = Modifier.size(84.dp).clip(CircleShape).background(palette.danger.copy(alpha = 0.14f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = palette.danger, modifier = Modifier.size(44.dp))
            }
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text("Something stopped the export", color = palette.textPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Text("Your project is completely safe and unchanged.", color = palette.textMuted, fontSize = 13.sp)
            }
            Surface(
                color = palette.danger.copy(alpha = 0.08f),
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(0.7.dp, palette.danger.copy(alpha = 0.30f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Surface(color = palette.danger.copy(alpha = 0.14f), shape = CircleShape) {
                            Text(code.code, color = palette.danger, fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp))
                        }
                        Spacer(Modifier.weight(1f))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier.clickable { onCopyDiagnostics(code) }
                        ) {
                            Icon(if (copiedDiagnostics) Icons.Outlined.Check else Icons.Outlined.ContentCopy, contentDescription = null, tint = if (copiedDiagnostics) palette.success else palette.accentPrimary, modifier = Modifier.size(13.dp))
                            Text(if (copiedDiagnostics) "Copied" else "Copy diagnostics", color = if (copiedDiagnostics) palette.success else palette.accentPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    Text(store.exportFailureReason, color = palette.textPrimary.copy(alpha = 0.9f), fontFamily = FontFamily.Monospace, fontSize = 11.5.sp)
                }
            }
        }

        Spacer(Modifier.weight(1f))

        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 22.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Button(
                onClick = { onRecover(code) },
                shape = RoundedCornerShape(14.dp),
                elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                modifier = Modifier.fillMaxWidth().height(50.dp)
            ) {
                Text(code.recommendedAction, fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(13.dp),
                border = BorderStroke(0.7.dp, hairline),
                modifier = Modifier.fillMaxWidth().height(44.dp).clip(RoundedCornerShape(13.dp)).clickable(onClick = onAdjustSettings)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Text("Adjust Export Settings", color = palette.textMuted, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun FlowSegmentedRow(
    title: String,
    options: List<Pair<String, String>>,
    selected: String,
    palette: ClypraPalette,
    onSelect: (String) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Text(title, color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            options.forEach { (label, sub) ->
                val active = label == selected
                Surface(
                    color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                    shape = RoundedCornerShape(10.dp),
                    border = if (active) BorderStroke(1.2.dp, palette.accentPrimary) else null,
                    modifier = Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(10.dp)).clickable { onSelect(label) }
                ) {
                    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(label, color = if (active) palette.accentPrimary else palette.textPrimary, fontSize = 12.5.sp, fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold, lineHeight = 14.sp)
                        Text(sub, color = if (active) palette.accentPrimary.copy(alpha = 0.84f) else palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.Medium, lineHeight = 11.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun FlowStepChip(title: String, active: Boolean, done: Boolean, palette: ClypraPalette) {
    Surface(
        color = when {
            done -> palette.success.copy(alpha = 0.14f)
            active -> palette.accentPrimary.copy(alpha = 0.16f)
            else -> palette.surfaceCard
        },
        shape = CircleShape
    ) {
        Row(Modifier.padding(horizontal = 9.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (done) Icon(Icons.Outlined.Check, contentDescription = null, tint = palette.success, modifier = Modifier.size(10.dp))
            else if (active) Box(Modifier.size(5.dp).clip(CircleShape).background(palette.accentPrimary))
            Text(
                title,
                color = when { done -> palette.success; active -> palette.accentPrimary; else -> palette.textMuted },
                fontSize = 10.5.sp, fontWeight = if (active || done) FontWeight.Bold else FontWeight.Medium
            )
        }
    }
}

@Composable
private fun FlowMetricCell(label: String, value: String, modifier: Modifier) {
    val palette = LocalClypraPalette.current
    Column(modifier = modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.Medium)
        Text(
            value,
            color = palette.textPrimary,
            maxLines = 1,
            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.5.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum")
        )
    }
}
