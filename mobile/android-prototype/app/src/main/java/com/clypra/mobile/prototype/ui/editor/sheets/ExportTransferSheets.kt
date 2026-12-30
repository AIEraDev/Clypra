package com.clypra.mobile.prototype.ui.editor.sheets

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.WorkspacePremium
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.engine.VideoExportEngine
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.ExportConfig
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.platform.PlatformShareHelper
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.ExportStage
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraPalette
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.components.ProjectPosterImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

private enum class ExportPreset(
    val title: String,
    val subtitle: String,
    val resolution: String,
    val fps: Int,
    val quality: String,
    val icon: ImageVector
) {
    DRAFT("Draft", "720p · Fast", "720p", 30, "Balanced", Icons.Outlined.Bolt),
    SOCIAL("Social", "1080p · Best", "1080p", 30, "High", Icons.Outlined.AutoAwesome),
    STUDIO_4K("Studio 4K", "4K · Master", "4K", 60, "Master", Icons.Outlined.WorkspacePremium);

    fun matches(config: ExportConfig): Boolean =
        config.resolution == resolution && config.fps == fps && config.quality == quality
}

private fun exportFriendlyFilterLabel(raw: String): String = when (raw) {
    "builtin:teal-orange" -> "Teal & Orange"
    "builtin:warm-film" -> "Warm Film"
    "builtin:moody-fade" -> "Moody Fade"
    "builtin:noir" -> "Noir B&W"
    else -> if (raw.lowercase(Locale.US).endsWith(".cube")) {
        File(raw).nameWithoutExtension
    } else raw
}

private fun exportEstimatedBitrateMbps(config: ExportConfig): Double {
    val base = when (config.resolution) {
        "4K" -> 32.0
        "1080p" -> 12.0
        else -> 5.5
    }
    val fpsMult = when (config.fps) {
        60 -> 1.45
        24 -> 0.9
        else -> 1.0
    }
    val qMult = when (config.quality) {
        "Master" -> 1.5
        "Balanced" -> 0.72
        else -> 1.0
    }
    return base * fpsMult * qMult
}

private fun exportFormatDuration(sec: Double): String {
    val total = sec.toInt().coerceAtLeast(0)
    return String.format(Locale.US, "%02d:%02d", total / 60, total % 60)
}

private fun projectSummaryBadges(project: Project?): List<String> {
    if (project == null) return emptyList()
    val out = mutableListOf<String>()
    (project.clips.firstOrNull { it.kind == ClipKind.FILTER && it.filterPreset != "None" && it.filterPreset.isNotEmpty() }
        ?: project.clips.firstOrNull { it.filterPreset != "None" && it.filterPreset.isNotEmpty() })?.let {
        out.add("LUT: ${exportFriendlyFilterLabel(it.filterPreset)}")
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
    val haptic = LocalHapticFeedback.current
    val isDark = palette.isDark
    val cardBg = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA)
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val hairline = if (isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    val proj = store.activeProject
    val canExport = proj?.clips?.isNotEmpty() == true
    val (outW, outH) = VideoExportEngine.resolveRenderSize(
        proj?.aspectRatio ?: store.defaultAspect,
        store.exportConfig.resolution
    )
    val estMb = VideoExportEngine.estimateSizeMb(proj, store.exportConfig)
    val estMbps = exportEstimatedBitrateMbps(store.exportConfig)
    val badges = remember(proj) { projectSummaryBadges(proj) }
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
        ) {
            // Header
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(start = 18.dp, end = 18.dp, top = 2.dp, bottom = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            "Export Video",
                            color = palette.textPrimary,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.4).sp
                        )
                        Surface(
                            color = palette.accentPrimary.copy(alpha = 0.14f),
                            shape = CircleShape
                        ) {
                            Text(
                                "H.264 · MP4",
                                color = palette.accentPrimary,
                                fontSize = 9.5.sp,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                            )
                        }
                    }
                    Text(
                        "${outW}×${outH} · ${store.exportConfig.fps} fps · ${store.exportConfig.quality}",
                        color = palette.textMuted,
                        fontSize = 12.sp
                    )
                }
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painterResource(ClypraIcons.Close),
                        contentDescription = "Close",
                        tint = palette.textPrimary,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }

            // Scrollable Settings Body
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(start = 18.dp, end = 18.dp, bottom = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                // Live Project Summary Card
                if (proj != null) {
                    val isWide = proj.aspectRatio == "16:9" || proj.aspectRatio == "21:9"
                    Surface(
                        color = cardBg,
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(0.7.dp, hairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(width = if (isWide) 72.dp else 48.dp, height = if (isWide) 44.dp else 64.dp)
                                    .clip(RoundedCornerShape(9.dp))
                                    .border(0.7.dp, hairline, RoundedCornerShape(9.dp))
                            ) {
                                ProjectPosterImage(
                                    store = store,
                                    project = proj,
                                    modifier = Modifier.fillMaxSize(),
                                    showPlayFallback = true
                                )
                            }
                            Column(
                                modifier = Modifier.weight(1f),
                                verticalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Text(
                                    proj.name,
                                    color = palette.textPrimary,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    "${proj.aspectRatio} · ${store.formatTimecode(proj.totalDurationSec)} · ${proj.clips.size} clip${if (proj.clips.size == 1) "" else "s"}",
                                    color = palette.textMuted,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.Medium
                                )
                                if (badges.isNotEmpty()) {
                                    Row(
                                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                                    ) {
                                        badges.forEach { badge ->
                                            Surface(
                                                color = if (isDark) Color.White.copy(alpha = 0.08f) else Color.Black.copy(alpha = 0.06f),
                                                shape = CircleShape
                                            ) {
                                                Text(
                                                    badge,
                                                    color = palette.textPrimary.copy(alpha = 0.88f),
                                                    fontSize = 10.sp,
                                                    fontWeight = FontWeight.SemiBold,
                                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.5.dp)
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Quick One-Tap Presets
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        "Quick Preset",
                        color = palette.textMuted,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 2.dp)
                    )
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        ExportPreset.entries.forEach { preset ->
                            val active = preset.matches(store.exportConfig)
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else cardBg,
                                shape = RoundedCornerShape(11.dp),
                                border = BorderStroke(if (active) 1.2.dp else 0.7.dp, if (active) palette.accentPrimary else hairline),
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(11.dp))
                                    .clickable {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        store.exportConfig = store.exportConfig.copy(
                                            resolution = preset.resolution,
                                            fps = preset.fps,
                                            quality = preset.quality
                                        )
                                    }
                            ) {
                                Column(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 9.dp),
                                    verticalArrangement = Arrangement.spacedBy(2.dp)
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        Icon(
                                            preset.icon,
                                            contentDescription = null,
                                            tint = if (active) palette.accentPrimary else palette.textPrimary,
                                            modifier = Modifier.size(12.dp)
                                        )
                                        Text(
                                            preset.title,
                                            color = if (active) palette.accentPrimary else palette.textPrimary,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Bold,
                                            maxLines = 1
                                        )
                                    }
                                    Text(
                                        preset.subtitle,
                                        color = if (active) palette.accentPrimary.copy(alpha = 0.85f) else palette.textMuted,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }
                }

                if (store.scenario.lowBattery) {
                    Surface(
                        color = palette.warning.copy(alpha = 0.14f),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(0.7.dp, palette.warning.copy(alpha = 0.35f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(Modifier.padding(11.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = palette.warning, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                "Battery low (11%). 1080p uses noticeably less power than 4K.",
                                color = palette.textPrimary,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }

                // Detailed Controls Card
                Surface(
                    color = cardBg,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(0.7.dp, hairline),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Text("Resolution", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf("720p" to "HD · Small", "1080p" to "FHD · Best", "4K" to "UHD · Crisp").forEach { (label, sub) ->
                                    SegmentedPill(label, sub, store.exportConfig.resolution == label, Modifier.weight(1f)) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        store.exportConfig = store.exportConfig.copy(resolution = label)
                                    }
                                }
                            }
                        }
                        HorizontalDivider(thickness = 0.5.dp, color = hairline)
                        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Text("Frame Rate", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(24 to "Cinema", 30 to "Standard", 60 to "Smooth").forEach { (f, sub) ->
                                    SegmentedPill("$f fps", sub, store.exportConfig.fps == f, Modifier.weight(1f)) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        store.exportConfig = store.exportConfig.copy(fps = f)
                                    }
                                }
                            }
                        }
                        HorizontalDivider(thickness = 0.5.dp, color = hairline)
                        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Text("Quality", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf("Balanced" to "Compact", "High" to "Sharp", "Master" to "Maximum").forEach { (q, sub) ->
                                    SegmentedPill(q, sub, store.exportConfig.quality == q, Modifier.weight(1f)) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                        store.exportConfig = store.exportConfig.copy(quality = q)
                                    }
                                }
                            }
                        }
                    }
                }

                // Destination folder confirmation (always auto-saved)
                Surface(
                    color = cardBg,
                    shape = RoundedCornerShape(13.dp),
                    border = BorderStroke(0.7.dp, hairline),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(30.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(palette.success.copy(alpha = 0.14f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Outlined.Folder,
                                contentDescription = null,
                                tint = palette.success,
                                modifier = Modifier.size(15.dp)
                            )
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            Text("Auto-saved to Movies / Clypra", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            Text("Saved automatically when export finishes", color = palette.textMuted, fontSize = 10.5.sp)
                        }
                        Icon(
                            Icons.Outlined.CheckCircle,
                            contentDescription = null,
                            tint = palette.success,
                            modifier = Modifier.size(17.dp)
                        )
                    }
                }

                // Estimate Summary Strip
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        Text("Estimated output", color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                        Text(
                            String.format(Locale.US, "%d×%d · ~%.1f Mbps · Originals only", outW, outH, estMbps),
                            color = palette.textPrimary.copy(alpha = 0.8f),
                            fontSize = 11.sp
                        )
                    }
                    Text(
                        String.format(Locale.US, "~%.1f MB", estMb),
                        color = palette.textPrimary,
                        style = TextStyle(
                            fontFamily = FontFamily.Monospace,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            fontFeatureSettings = "tnum"
                        )
                    )
                }
            }

            // Sticky Primary CTA
            HorizontalDivider(thickness = 0.5.dp, color = hairline)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(if (isDark) palette.surfaceCard else Color.White)
                    .padding(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 16.dp)
            ) {
                Button(
                    onClick = {
                        if (!canExport) return@Button
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        store.activeSheet = EditorSheet.NONE
                        store.exportProgress = 0f
                        store.exportOutputPath = null
                        store.exportActualBytes = 0L
                        store.exportStageLabel = "Preparing timeline…"
                        store.exportStage = ExportStage.RUNNING
                    },
                    enabled = canExport,
                    shape = RoundedCornerShape(14.dp),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    modifier = Modifier.fillMaxWidth().height(50.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = palette.accentPrimary,
                        contentColor = palette.accentOnPrimary,
                        disabledContainerColor = palette.accentPrimary.copy(alpha = 0.45f),
                        disabledContentColor = palette.accentOnPrimary.copy(alpha = 0.7f)
                    )
                ) {
                    Icon(painterResource(ClypraIcons.Export), contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        if (canExport) "Export Video" else "Add Clips to Export",
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.5.sp
                    )
                    if (canExport) {
                        Spacer(Modifier.weight(1f))
                        Surface(
                            color = palette.accentOnPrimary.copy(alpha = 0.16f),
                            shape = CircleShape
                        ) {
                            Text(
                                String.format(Locale.US, "~%.1f MB", estMb),
                                color = palette.accentOnPrimary,
                                style = TextStyle(
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.Bold,
                                    fontFeatureSettings = "tnum"
                                ),
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.5.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SegmentedPill(
    label: String,
    subtitle: String,
    selected: Boolean,
    modifier: Modifier,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (selected) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceCard,
        shape = RoundedCornerShape(10.dp),
        border = if (selected) BorderStroke(1.2.dp, palette.accentPrimary) else null,
        modifier = modifier
            .height(44.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(
                label,
                color = if (selected) palette.accentPrimary else palette.textPrimary,
                fontSize = 12.5.sp,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                lineHeight = 14.sp
            )
            Text(
                subtitle,
                color = if (selected) palette.accentPrimary.copy(alpha = 0.82f) else palette.textMuted,
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Medium,
                lineHeight = 11.sp
            )
        }
    }
}

@Composable
fun ExportProgressAndResultOverlay(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val clipboard = LocalClipboardManager.current
    val proj = store.activeProject
    val seedColor = proj?.clips?.firstOrNull()?.let { Color(it.colorSeedHex) } ?: Color(0xFF2B4C7E)
    val cardBg = if (isDark) palette.surfaceCard.opacityCompat(0.96f) else Color.White.opacityCompat(0.98f)
    val hairline = if (isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault
    val (outW, outH) = VideoExportEngine.resolveRenderSize(
        proj?.aspectRatio ?: store.defaultAspect,
        store.exportConfig.resolution
    )

    var confirmCancel by remember { mutableStateOf(false) }
    var gallerySaved by remember { mutableStateOf(false) }
    var gallerySavedMsg by remember { mutableStateOf<String?>(null) }
    var savingToGallery by remember { mutableStateOf(false) }
    var startedAtMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var elapsedSec by remember { mutableStateOf(0.0) }
    var checkPopped by remember { mutableStateOf(false) }
    var copiedError by remember { mutableStateOf(false) }

    val smoothProgress by animateFloatAsState(
        targetValue = store.exportProgress.coerceIn(0.02f, 1f),
        animationSpec = tween(durationMillis = 240),
        label = "export_progress"
    )
    val checkScale by animateFloatAsState(
        targetValue = if (checkPopped) 1f else 0.45f,
        animationSpec = spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Spring.StiffnessMediumLow),
        label = "check_scale"
    )

    val stageStepIndex = when {
        store.exportProgress >= 0.99f || store.exportStage == ExportStage.COMPLETE -> 2
        store.exportProgress >= 0.08f -> 1
        else -> 0
    }

    LaunchedEffect(store.exportStage) {
        if (store.exportStage == ExportStage.RUNNING) {
            startedAtMs = System.currentTimeMillis()
            elapsedSec = 0.0
            gallerySaved = false
            gallerySavedMsg = null
            savingToGallery = false
            checkPopped = false
            copiedError = false
            if (com.clypra.mobile.prototype.BuildConfig.DEBUG && store.scenario.exportShouldFail) {
                delay(400L)
                store.exportFailureReason = "Simulated storage/encoder error (debug scenario)."
                store.exportStage = ExportStage.FAILED
                return@LaunchedEffect
            }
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
                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                    savingToGallery = true
                    VideoExportEngine.saveToGallery(context, outFile, outFile.nameWithoutExtension) { ok, msg ->
                        savingToGallery = false
                        gallerySaved = ok
                        gallerySavedMsg = msg
                    }
                },
                onFailure = { reason ->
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

    val glowColor = when (store.exportStage) {
        ExportStage.COMPLETE -> palette.success
        ExportStage.FAILED -> palette.danger
        else -> seedColor
    }

    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.Center
    ) {
        // Sibling backdrop barrier stops touches leaking to the editor underneath
        // WITHOUT swallowing taps or scrolls inside the export card.
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(
                    if (isDark) Color(0xFF06080B).copy(alpha = 0.96f) else Color(0xFFEEF2F7).copy(alpha = 0.96f)
                )
                .background(
                    Brush.radialGradient(
                        colors = listOf(glowColor.copy(alpha = if (isDark) 0.24f else 0.14f), Color.Transparent),
                        radius = 780f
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
        Surface(
            color = cardBg,
            shape = RoundedCornerShape(24.dp),
            border = BorderStroke(0.9.dp, hairline),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 22.dp)
                .widthIn(max = 360.dp)
                .shadow(elevation = if (isDark) 24.dp else 14.dp, shape = RoundedCornerShape(24.dp))
        ) {
            Column(
                modifier = Modifier.padding(22.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                when (store.exportStage) {
                    ExportStage.RUNNING -> {
                        val etaText = if (store.exportProgress >= 0.10f && elapsedSec >= 0.8) {
                            val totalEst = elapsedSec / store.exportProgress.coerceAtLeast(0.05f)
                            "~${exportFormatDuration((totalEst - elapsedSec).coerceAtLeast(0.0))}"
                        } else "Calculating…"

                        Box(modifier = Modifier.size(134.dp), contentAlignment = Alignment.Center) {
                            val accentSoft = palette.accentSoft
                            val accentPrimary = palette.accentPrimary
                            val trackColor = palette.surfaceRaised
                            Canvas(modifier = Modifier.size(124.dp)) {
                                drawCircle(
                                    color = accentPrimary.copy(alpha = 0.10f),
                                    style = Stroke(width = 16.dp.toPx())
                                )
                                drawCircle(
                                    color = trackColor,
                                    style = Stroke(width = 7.dp.toPx())
                                )
                                drawArc(
                                    brush = Brush.sweepGradient(listOf(accentSoft, accentPrimary, accentSoft)),
                                    startAngle = -90f,
                                    sweepAngle = smoothProgress * 360f,
                                    useCenter = false,
                                    style = Stroke(width = 7.dp.toPx(), cap = StrokeCap.Round)
                                )
                            }
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    "${(store.exportProgress * 100).toInt()}%",
                                    color = palette.textPrimary,
                                    style = TextStyle(
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 28.sp,
                                        fontWeight = FontWeight.Bold,
                                        fontFeatureSettings = "tnum"
                                    )
                                )
                                Text(
                                    "${store.exportConfig.resolution} · ${store.exportConfig.fps}",
                                    color = palette.textMuted,
                                    style = TextStyle(
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        fontFeatureSettings = "tnum"
                                    )
                                )
                            }
                        }

                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Text(
                                store.exportStageLabel,
                                color = palette.textPrimary,
                                fontSize = 17.sp,
                                fontWeight = FontWeight.Bold,
                                textAlign = TextAlign.Center
                            )
                            proj?.let {
                                Text(
                                    it.name,
                                    color = palette.textMuted,
                                    fontSize = 12.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            ExportStepPill("Prepare", active = stageStepIndex == 0, done = stageStepIndex > 0, palette = palette)
                            ExportStepPill("Render", active = stageStepIndex == 1, done = stageStepIndex > 1, palette = palette)
                            ExportStepPill("Finalize", active = stageStepIndex == 2, done = false, palette = palette)
                        }

                        Surface(
                            color = palette.surfaceRaised.copy(alpha = if (isDark) 0.7f else 0.9f),
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(0.7.dp, hairline),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                ExportMetricBlock("Elapsed", exportFormatDuration(elapsedSec), Modifier.weight(1f))
                                Box(Modifier.width(0.7.dp).height(24.dp).background(hairline))
                                ExportMetricBlock("Remaining", etaText, Modifier.weight(1f))
                                Box(Modifier.width(0.7.dp).height(24.dp).background(hairline))
                                ExportMetricBlock("Output", "${outW}×${outH}", Modifier.weight(1f))
                            }
                        }

                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(6.dp)
                                    .clip(CircleShape)
                                    .background(palette.success)
                            )
                            Text(
                                "Original media · keeping screen awake",
                                color = palette.textMuted,
                                fontSize = 11.5.sp
                            )
                        }

                        Surface(
                            color = palette.surfaceRaised,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(0.8.dp, hairline),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(44.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .clickable {
                                    if (store.exportProgress > 0.15f) confirmCancel = true
                                    else {
                                        VideoExportEngine.cancel()
                                        store.exportStage = ExportStage.IDLE
                                    }
                                }
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    "Cancel Export",
                                    color = palette.textPrimary.copy(alpha = 0.88f),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }

                    ExportStage.COMPLETE -> {
                        val actualMb = store.exportActualBytes / 1_048_576.0
                        val outFile = store.exportOutputPath?.let { File(it) }

                        Box(
                            modifier = Modifier
                                .size(78.dp)
                                .scale(checkScale)
                                .clip(CircleShape)
                                .background(palette.success.copy(alpha = 0.14f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Outlined.CheckCircle,
                                contentDescription = null,
                                tint = palette.success,
                                modifier = Modifier.size(52.dp)
                            )
                        }

                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Text(
                                "Export Complete",
                                color = palette.textPrimary,
                                fontWeight = FontWeight.Bold,
                                fontSize = 22.sp,
                                letterSpacing = (-0.4).sp
                            )
                            Text(
                                proj?.name ?: "Clypra Export",
                                color = palette.textMuted,
                                fontSize = 12.5.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }

                        // Inline Spec Summary Grid
                        Surface(
                            color = palette.surfaceRaised.copy(alpha = if (isDark) 0.75f else 0.95f),
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(0.7.dp, hairline),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    ExportMetricBlock("Resolution", "${outW}×${outH}", Modifier.weight(1f))
                                    Box(Modifier.width(0.7.dp).height(26.dp).background(hairline))
                                    ExportMetricBlock("Frame Rate", "${store.exportConfig.fps} fps", Modifier.weight(1f))
                                }
                                HorizontalDivider(thickness = 0.5.dp, color = hairline)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    ExportMetricBlock("Duration", store.formatTimecode(proj?.totalDurationSec ?: 0.0), Modifier.weight(1f))
                                    Box(Modifier.width(0.7.dp).height(26.dp).background(hairline))
                                    ExportMetricBlock("File Size", String.format(Locale.US, "%.1f MB", actualMb), Modifier.weight(1f))
                                }
                            }
                        }

                        if (savingToGallery) {
                            Surface(color = palette.accentPrimary.copy(alpha = 0.14f), shape = CircleShape) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    CircularProgressIndicator(
                                        color = palette.accentPrimary,
                                        strokeWidth = 1.8.dp,
                                        modifier = Modifier.size(12.dp)
                                    )
                                    Text(
                                        "Saving to Movies / Clypra…",
                                        color = palette.accentPrimary,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                            }
                        } else {
                            gallerySavedMsg?.let { msg ->
                                val tone = if (gallerySaved) palette.success else palette.warning
                                Surface(color = tone.copy(alpha = 0.14f), shape = CircleShape) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                                    ) {
                                        Icon(
                                            if (gallerySaved) Icons.Outlined.CheckCircle else Icons.Outlined.ErrorOutline,
                                            contentDescription = null,
                                            tint = tone,
                                            modifier = Modifier.size(13.dp)
                                        )
                                        Text(msg, color = tone, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                                        if (!gallerySaved && outFile != null && outFile.exists()) {
                                            Text(
                                                "Retry",
                                                color = palette.accentPrimary,
                                                fontSize = 11.5.sp,
                                                fontWeight = FontWeight.Bold,
                                                modifier = Modifier
                                                    .padding(start = 4.dp)
                                                    .clickable {
                                                        savingToGallery = true
                                                        VideoExportEngine.saveToGallery(context, outFile, outFile.nameWithoutExtension) { ok, retryMsg ->
                                                            savingToGallery = false
                                                            gallerySaved = ok
                                                            gallerySavedMsg = retryMsg
                                                        }
                                                    }
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        // Primary Action (already auto-saved to Movies / Clypra)
                        Button(
                            shape = RoundedCornerShape(12.dp),
                            elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                            modifier = Modifier.fillMaxWidth().height(48.dp),
                            onClick = {
                                val title = proj?.name ?: "Clypra Export"
                                if (outFile != null && outFile.exists()) {
                                    PlatformShareHelper.shareVideoFile(context, outFile, title)
                                } else {
                                    PlatformShareHelper.openShareSheet(context, title, "$title (${store.exportConfig.resolution} ${store.exportConfig.fps}fps)")
                                }
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = palette.accentPrimary,
                                contentColor = palette.accentOnPrimary
                            )
                        ) {
                            Icon(Icons.Outlined.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(7.dp))
                            Text("Share MP4", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        }

                        // Send to Desktop Direct Handoff (LocalSend v2)
                        Surface(
                            color = palette.surfaceRaised.copy(alpha = 0.7f),
                            shape = RoundedCornerShape(11.dp),
                            border = BorderStroke(0.7.dp, hairline),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(40.dp)
                                .clip(RoundedCornerShape(11.dp))
                                .clickable {
                                    store.preferredSendMode = "export"
                                    store.exportStage = ExportStage.IDLE
                                    store.activeSheet = EditorSheet.SEND_TO_DESKTOP
                                }
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.Center,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    painterResource(ClypraIcons.LaunchPhoneTransfer),
                                    contentDescription = null,
                                    tint = palette.textPrimary.copy(alpha = 0.9f),
                                    modifier = Modifier.size(15.dp)
                                )
                                Spacer(Modifier.width(7.dp))
                                Text(
                                    "Send to Desktop (Wi-Fi)",
                                    color = palette.textPrimary.copy(alpha = 0.9f),
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }

                        TextButton(onClick = { store.exportStage = ExportStage.IDLE }) {
                            Text("Done", color = palette.textMuted, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    ExportStage.FAILED -> {
                        Box(
                            modifier = Modifier
                                .size(76.dp)
                                .clip(CircleShape)
                                .background(palette.danger.copy(alpha = 0.14f)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Outlined.WarningAmber,
                                contentDescription = null,
                                tint = palette.danger,
                                modifier = Modifier.size(40.dp)
                            )
                        }
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Text("Export Failed", color = palette.textPrimary, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                            Text("Your project is completely safe and unchanged.", color = palette.textMuted, fontSize = 12.sp)
                        }

                        Surface(
                            color = palette.danger.copy(alpha = 0.08f),
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(0.7.dp, palette.danger.copy(alpha = 0.28f)),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Text(
                                    store.exportFailureReason,
                                    color = palette.textPrimary.copy(alpha = 0.9f),
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp
                                )
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                    modifier = Modifier.clickable {
                                        clipboard.setText(AnnotatedString(store.exportFailureReason))
                                        copiedError = true
                                    }
                                ) {
                                    Icon(
                                        if (copiedError) Icons.Outlined.Check else Icons.Outlined.ContentCopy,
                                        contentDescription = null,
                                        tint = if (copiedError) palette.success else palette.accentPrimary,
                                        modifier = Modifier.size(12.dp)
                                    )
                                    Text(
                                        if (copiedError) "Error copied" else "Copy error details",
                                        color = if (copiedError) palette.success else palette.accentPrimary,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                }
                            }
                        }

                        Button(
                            shape = RoundedCornerShape(12.dp),
                            elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            onClick = {
                                copiedError = false
                                store.scenario = store.scenario.copy(exportShouldFail = false)
                                store.exportConfig = store.exportConfig.copy(resolution = "1080p")
                                store.exportProgress = 0f
                                store.exportStage = ExportStage.RUNNING
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = palette.accentPrimary,
                                contentColor = palette.accentOnPrimary
                            )
                        ) { Text("Retry at 1080p", fontWeight = FontWeight.Bold, fontSize = 14.sp) }

                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Surface(
                                color = palette.surfaceRaised,
                                shape = RoundedCornerShape(11.dp),
                                border = BorderStroke(0.7.dp, hairline),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(42.dp)
                                    .clip(RoundedCornerShape(11.dp))
                                    .clickable {
                                        store.exportStage = ExportStage.IDLE
                                        store.activeSheet = EditorSheet.EXPORT_SETTINGS
                                    }
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Text("Export Settings", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                            Surface(
                                color = palette.surfaceRaised.copy(alpha = 0.6f),
                                shape = RoundedCornerShape(11.dp),
                                border = BorderStroke(0.7.dp, hairline),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(42.dp)
                                    .clip(RoundedCornerShape(11.dp))
                                    .clickable { store.exportStage = ExportStage.IDLE }
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Text("Close", color = palette.textMuted, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }

                    ExportStage.IDLE -> Unit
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
                    onClick = { confirmCancel = false; VideoExportEngine.cancel(); store.exportStage = ExportStage.IDLE },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = palette.onDanger)
                ) { Text("Stop Export") }
            },
            dismissButton = { TextButton(onClick = { confirmCancel = false }) { Text("Keep Exporting") } }
        )
    }
}

private fun Color.opacityCompat(alpha: Float): Color = this.copy(alpha = alpha)

@Composable
private fun ExportStepPill(title: String, active: Boolean, done: Boolean, palette: ClypraPalette) {
    Surface(
        color = when {
            done -> palette.success.copy(alpha = 0.14f)
            active -> palette.accentPrimary.copy(alpha = 0.16f)
            else -> palette.surfaceRaised.copy(alpha = 0.7f)
        },
        shape = CircleShape
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            if (done) {
                Icon(Icons.Outlined.Check, contentDescription = null, tint = palette.success, modifier = Modifier.size(10.dp))
            } else if (active) {
                Box(Modifier.size(5.dp).clip(CircleShape).background(palette.accentPrimary))
            }
            Text(
                title,
                color = when {
                    done -> palette.success
                    active -> palette.accentPrimary
                    else -> palette.textMuted
                },
                fontSize = 10.5.sp,
                fontWeight = if (active || done) FontWeight.Bold else FontWeight.Medium
            )
        }
    }
}

@Composable
private fun ExportMetricBlock(label: String, value: String, modifier: Modifier) {
    val palette = LocalClypraPalette.current
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        Text(label, color = palette.textMuted, fontSize = 10.sp, fontWeight = FontWeight.Medium)
        Text(
            value,
            color = palette.textPrimary,
            maxLines = 1,
            style = TextStyle(
                fontFamily = FontFamily.Monospace,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                fontFeatureSettings = "tnum"
            )
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SendToDesktopModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val cardBg = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA)
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val canExport = store.activeProject?.clips?.isNotEmpty() == true

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() }
    ) {
        val ctx = LocalContext.current
        val scope = rememberCoroutineScope()
        var sendMode by remember {
            mutableStateOf(store.preferredSendMode.also { store.preferredSendMode = "project" })
        }
        var manualHost by remember { mutableStateOf("") }
        var peers by remember { mutableStateOf<List<com.clypra.mobile.prototype.engine.LocalSendPeer>>(emptyList()) }
        var isScanning by remember { mutableStateOf(false) }
        var isSending by remember { mutableStateOf(false) }
        var statusText by remember { mutableStateOf<String?>(null) }
        var errorText by remember { mutableStateOf<String?>(null) }
        var doneText by remember { mutableStateOf<String?>(null) }
        var uploadProgress by remember { mutableStateOf(0f) }
        var pickedSpec by remember { mutableStateOf<com.clypra.mobile.prototype.engine.LocalSendFileSpec?>(null) }

        val anyFilePicker = androidx.activity.compose.rememberLauncherForActivityResult(
            contract = androidx.activity.result.contract.ActivityResultContracts.OpenDocument()
        ) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            scope.launch(kotlinx.coroutines.Dispatchers.IO) {
                runCatching {
                    val resolver = ctx.contentResolver
                    val displayName = resolver.query(
                        uri,
                        arrayOf(android.provider.OpenableColumns.DISPLAY_NAME),
                        null, null, null
                    )?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
                        ?.takeIf { it.isNotBlank() }
                        ?: "shared_${System.currentTimeMillis()}"
                    val safeName = displayName.replace(Regex("[^A-Za-z0-9._\\- ]"), "_").trim().ifBlank { "shared_file" }
                    val transferDir = java.io.File(ctx.cacheDir, "localsend_tmp").apply { mkdirs() }
                    val dest = java.io.File(transferDir, safeName)
                    resolver.openInputStream(uri)?.use { input ->
                        dest.outputStream().use { output -> input.copyTo(output) }
                    } ?: return@runCatching
                    if (!dest.exists() || dest.length() <= 0L) {
                        dest.delete()
                        return@runCatching
                    }
                    val mime = resolver.getType(uri)?.takeIf { it.isNotBlank() }
                        ?: com.clypra.mobile.prototype.engine.LocalSendHelpers.mimeTypeForFileName(safeName)
                    val spec = com.clypra.mobile.prototype.engine.LocalSendFileSpec(
                        id = "picked-${dest.name}",
                        fileName = safeName,
                        file = dest,
                        sizeBytes = dest.length(),
                        mimeType = mime
                    )
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                        pickedSpec?.file?.let { prev -> if (prev.absolutePath != dest.absolutePath) prev.delete() }
                        pickedSpec = spec
                        sendMode = "file"
                        errorText = null
                        doneText = null
                    }
                }.onFailure { err ->
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                        errorText = "Couldn't read selected file: ${err.message ?: "unknown error"}"
                    }
                }
            }
        }

        androidx.compose.runtime.DisposableEffect(Unit) {
            onDispose {
                pickedSpec?.file?.delete()
            }
        }

        val files = remember(sendMode, pickedSpec, store.activeProject?.id, store.projects.firstOrNull()?.id) {
            when (sendMode) {
                "file" -> listOfNotNull(pickedSpec)
                "export" -> listOfNotNull(com.clypra.mobile.prototype.engine.LocalSendClient.latestExportFile(ctx))
                else -> (store.activeProject ?: store.projects.firstOrNull())?.let { com.clypra.mobile.prototype.engine.LocalSendClient.collectProjectFiles(ctx, it) }.orEmpty()
            }
        }
        val totalMB = files.sumOf { it.sizeBytes } / 1_048_576.0

        LaunchedEffect(Unit) {
            isScanning = true
            peers = com.clypra.mobile.prototype.engine.LocalSendClient.discoverPeers()
            isScanning = false
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .padding(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Send to Desktop", color = palette.textPrimary, fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp)
                    Text("LocalSend v2 · Direct Wi-Fi handoff", color = palette.textMuted, fontSize = 12.sp)
                }
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable {
                            com.clypra.mobile.prototype.engine.LocalSendClient.cancel()
                            store.activeSheet = EditorSheet.NONE
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(16.dp))
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("project" to "Project Bundle", "export" to "Latest Export", "file" to "Any File").forEach { (id, lbl) ->
                    val on = sendMode == id
                    Surface(
                        color = if (on) palette.accentPrimary else cardBg,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f).height(36.dp).clip(RoundedCornerShape(10.dp)).clickable {
                            if (id == "file") {
                                anyFilePicker.launch(arrayOf("*/*"))
                            } else {
                                sendMode = id
                            }
                        }
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(lbl, color = if (on) palette.accentOnPrimary else palette.textPrimary, fontSize = 11.5.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium)
                        }
                    }
                }
            }

            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    when {
                        files.isEmpty() && sendMode == "export" -> "No exported MP4 found yet."
                        files.isEmpty() && sendMode == "file" -> "Tap Any File to pick a file."
                        files.isEmpty() -> "Project has no files."
                        sendMode == "file" -> String.format(java.util.Locale.US, "%s · %.1f MB", files[0].fileName, totalMB)
                        else -> String.format(java.util.Locale.US, "%d file%s · %.1f MB", files.size, if (files.size == 1) "" else "s", totalMB)
                    },
                    color = palette.textMuted,
                    fontSize = 11.sp,
                    modifier = Modifier.weight(1f)
                )
                if (!isScanning && !isSending) {
                    Text(
                        "Rescan",
                        color = palette.accentPrimary,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable {
                            scope.launch {
                                isScanning = true
                                errorText = null
                                peers = com.clypra.mobile.prototype.engine.LocalSendClient.discoverPeers()
                                isScanning = false
                            }
                        }
                    )
                }
            }

            if (isScanning || isSending || doneText != null || errorText != null) {
                Surface(color = cardBg, shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        when {
                            isSending -> {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                    Text(statusText ?: "Sending…", color = palette.textPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                    Text("${(uploadProgress * 100).toInt()}%", color = palette.accentPrimary, fontSize = 11.sp)
                                }
                                Box(Modifier.fillMaxWidth().height(5.dp).clip(CircleShape).background(glassBg)) {
                                    Box(Modifier.fillMaxWidth(uploadProgress.coerceIn(0.02f, 1f)).height(5.dp).clip(CircleShape).background(palette.accentPrimary))
                                }
                                Text("Cancel", color = palette.danger, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clickable {
                                    com.clypra.mobile.prototype.engine.LocalSendClient.cancel()
                                    isSending = false
                                    statusText = null
                                })
                            }
                            isScanning -> {
                                Text("Scanning local Wi-Fi for Clypra Desktop…", color = palette.textPrimary, fontSize = 12.sp)
                            }
                            doneText != null -> {
                                Text(doneText!!, color = Color(0xFF22C55E), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                            errorText != null -> {
                                Text(errorText!!, color = palette.danger, fontSize = 11.5.sp)
                            }
                        }
                    }
                }
            }

            if (peers.isEmpty() && !isScanning) {
                Surface(color = cardBg, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("No Clypra Desktop detected on LAN", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                        Text("Open Clypra Desktop on the same Wi-Fi, or enter its IP below.", color = palette.textMuted, fontSize = 11.5.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    }
                }
            } else {
                peers.forEach { peer ->
                    Surface(
                        color = cardBg,
                        shape = RoundedCornerShape(13.dp),
                        border = BorderStroke(0.7.dp, palette.borderDefault.copy(alpha = 0.5f)),
                        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(13.dp)).clickable(enabled = !isSending && files.isNotEmpty()) {
                            isSending = true
                            errorText = null
                            doneText = null
                            uploadProgress = 0f
                            scope.launch {
                                val res = com.clypra.mobile.prototype.engine.LocalSendClient.sendFiles(
                                    ctx, files, peer,
                                    onStatus = { statusText = it },
                                    onProgress = { pct, name ->
                                        uploadProgress = pct
                                        statusText = "Sending $name…"
                                    }
                                )
                                isSending = false
                                res.onSuccess { count ->
                                    doneText = "Sent $count file${if (count == 1) "" else "s"} to ${peer.alias}."
                                }.onFailure { err ->
                                    if (err.message != "Cancelled") errorText = err.message ?: "Transfer failed."
                                }
                            }
                        }
                    ) {
                        Row(Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Box(Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(palette.accentPrimary.copy(alpha = 0.14f)), contentAlignment = Alignment.Center) {
                                Icon(painterResource(ClypraIcons.LaunchPhoneTransfer), contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(18.dp))
                            }
                            Column(Modifier.weight(1f)) {
                                Text(peer.alias, color = palette.textPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                                Text("${peer.deviceModel ?: "Desktop"} · ${peer.ip}:${peer.port}", color = palette.textMuted, fontSize = 10.5.sp)
                            }
                            Surface(color = palette.accentPrimary, shape = CircleShape) {
                                Text("Send", color = palette.accentOnPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
                            }
                        }
                    }
                }
            }

            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(
                    Modifier.weight(1f).height(40.dp).clip(RoundedCornerShape(10.dp))
                        .background(cardBg).border(0.7.dp, palette.borderDefault.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.CenterStart
                ) {
                    if (manualHost.isEmpty()) Text("192.168.1.25:53317", color = palette.textMuted.copy(alpha = 0.55f), fontSize = 12.sp)
                    androidx.compose.foundation.text.BasicTextField(
                        value = manualHost,
                        onValueChange = { manualHost = it },
                        singleLine = true,
                        textStyle = androidx.compose.ui.text.TextStyle(color = palette.textPrimary, fontSize = 12.sp),
                        cursorBrush = androidx.compose.ui.graphics.SolidColor(palette.accentPrimary),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                Button(
                    onClick = {
                        scope.launch {
                            isScanning = true
                            errorText = null
                            val res = com.clypra.mobile.prototype.engine.LocalSendClient.probeManual(manualHost)
                            isScanning = false
                            res.onSuccess { p ->
                                if (peers.none { it.id == p.id }) peers = listOf(p) + peers
                            }.onFailure { err ->
                                errorText = err.message ?: "Could not connect."
                            }
                        }
                    },
                    enabled = manualHost.isNotBlank() && !isScanning,
                    shape = RoundedCornerShape(10.dp),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                    modifier = Modifier.height(40.dp)
                ) {
                    Text("Connect", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}
