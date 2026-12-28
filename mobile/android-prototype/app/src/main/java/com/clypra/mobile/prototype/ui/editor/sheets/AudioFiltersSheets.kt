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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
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
import androidx.compose.material3.SliderDefaults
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
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.engine.VoiceOverRecorder
import com.clypra.mobile.prototype.platform.RealMediaImporter
import com.clypra.mobile.prototype.model.ClipKind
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
    val context = LocalContext.current
    val devLog = remember { ClypraEngine() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val levels = remember { mutableStateListOf<Float>().apply { repeat(16) { add(0.12f) } } }
    var elapsedSec by remember { mutableStateOf(0.0) }
    var hasMicPerm by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        )
    }
    var micDenied by remember { mutableStateOf(false) }

    val startRecording = {
        store.isPlaying = false
        val started = VoiceOverRecorder.start(context)
        if (started) {
            store.isRecordingVoiceOver = true
            elapsedSec = 0.0
            for (i in levels.indices) levels[i] = 0.12f
        } else {
            store.showToast("Couldn't start microphone recording")
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        hasMicPerm = granted
        micDenied = !granted
        devLog.devLog("audio", "info", "mic_permission", "{\"granted\":$granted}")
        if (granted) {
            startRecording()
        } else {
            store.showToast("Microphone permission required")
        }
    }

    val audioPickerLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            val imported = RealMediaImporter.importUris(context, uris)
            devLog.devLog("audio", "info", "audio_import", "{\"requested\":${uris.size},\"imported\":${imported.size}}")
            if (imported.isNotEmpty()) {
                store.importMediaAssets(imported, asOverlay = false)
                store.showToast("Added ${imported.size} audio clip(s)")
                store.activeSheet = EditorSheet.NONE
            } else {
                store.showToast("Unsupported audio file")
            }
        }
    }

    LaunchedEffect(store.isRecordingVoiceOver) {
        while (store.isRecordingVoiceOver && VoiceOverRecorder.isRecording) {
            delay(80L)
            elapsedSec = VoiceOverRecorder.elapsedSeconds()
            store.voiceOverSeconds = elapsedSec
            val lvl = VoiceOverRecorder.sampleLevel().coerceIn(0.08f, 1f)
            if (levels.size >= 16) levels.removeAt(0)
            levels.add(lvl)
        }
    }

    val binAudio = store.activeProject?.resolvedBinAssets?.filter { it.kind == MediaKind.AUDIO }.orEmpty()

    ModalBottomSheet(
        onDismissRequest = {
            if (store.isRecordingVoiceOver) {
                VoiceOverRecorder.stopAndDiscard()
                store.isRecordingVoiceOver = false
                store.voiceOverSeconds = 0.0
            }
            store.activeSheet = EditorSheet.NONE
        },
        sheetState = sheetState,
        containerColor = palette.surfaceCard,
        dragHandle = { SheetDragHandlePill() },
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 22.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Header
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Audio & Voice-Over",
                    color = palette.textPrimary,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(if (palette.isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f))
                        .clickable {
                            if (store.isRecordingVoiceOver) {
                                VoiceOverRecorder.stopAndDiscard()
                                store.isRecordingVoiceOver = false
                                store.voiceOverSeconds = 0.0
                            }
                            store.activeSheet = EditorSheet.NONE
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = androidx.compose.ui.res.painterResource(ClypraIcons.Close),
                        contentDescription = "Close",
                        tint = palette.textPrimary,
                        modifier = Modifier.size(14.dp)
                    )
                }
            }

            // Section 1: Real Audio File Importer
            Surface(
                color = palette.surfaceRaised,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(0.75.dp, palette.borderDefault.copy(alpha = 0.6f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(enabled = !store.isRecordingVoiceOver) {
                        audioPickerLauncher.launch(arrayOf("audio/*"))
                    }
            ) {
                Row(
                    modifier = Modifier.padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(11.dp))
                            .background(palette.accentPrimary.copy(alpha = 0.16f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            painter = androidx.compose.ui.res.painterResource(ClypraIcons.AudioTab),
                            contentDescription = null,
                            tint = palette.accentPrimary,
                            modifier = Modifier.size(19.dp)
                        )
                    }
                    Column(Modifier.weight(1f)) {
                        Text("Import Audio", color = palette.textPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                        Text("MP3, WAV, M4A, AAC or FLAC", color = palette.textMuted, fontSize = 11.5.sp)
                    }
                    Text("Browse", color = palette.accentPrimary, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)
                }
            }

            // Section 2: Real Microphone Voice-Over Studio
            Surface(
                color = palette.surfaceRaised,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(
                    width = if (store.isRecordingVoiceOver) 1.25.dp else 0.75.dp,
                    color = if (store.isRecordingVoiceOver) palette.danger.copy(alpha = 0.7f) else palette.borderDefault.copy(alpha = 0.6f)
                ),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(
                            Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(if (store.isRecordingVoiceOver) palette.danger else palette.textMuted.copy(alpha = 0.45f))
                        )
                        Text(
                            if (store.isRecordingVoiceOver) "Recording Voice-Over" else "Voice-Over Recorder",
                            color = palette.textPrimary,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 13.5.sp,
                            modifier = Modifier.weight(1f)
                        )
                        val mins = (elapsedSec / 60).toInt()
                        val secs = (elapsedSec % 60).toInt()
                        val tenths = ((elapsedSec * 10) % 10).toInt()
                        Text(
                            String.format(java.util.Locale.US, "%02d:%02d.%d", mins, secs, tenths),
                            color = if (store.isRecordingVoiceOver) palette.danger else palette.textMuted,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }

                    // Live 16-bar microphone level meter
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(34.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (palette.isDark) Color.Black.copy(alpha = 0.22f) else Color.Black.copy(alpha = 0.06f))
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        levels.forEach { lvl ->
                            val animFrac by animateFloatAsState(
                                targetValue = if (store.isRecordingVoiceOver) lvl.coerceIn(0.14f, 1f) else 0.16f,
                                animationSpec = tween(durationMillis = 70),
                                label = "micBar"
                            )
                            Box(
                                Modifier
                                    .width(4.dp)
                                    .fillMaxHeight(animFrac)
                                    .clip(CircleShape)
                                    .background(if (store.isRecordingVoiceOver) palette.danger else palette.textMuted.copy(alpha = 0.35f))
                            )
                        }
                    }

                    if (!hasMicPerm && micDenied) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Outlined.Mic, contentDescription = null, tint = palette.warning, modifier = Modifier.size(16.dp))
                            Text(
                                "Microphone access denied. Enable it in Settings.",
                                color = palette.warning,
                                fontSize = 11.5.sp,
                                modifier = Modifier.weight(1f)
                            )
                            TextButton(onClick = {
                                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                                    data = Uri.fromParts("package", context.packageName, null)
                                }
                                runCatching { context.startActivity(intent) }
                            }) { Text("Settings", fontSize = 12.sp) }
                        }
                    }

                    if (store.isRecordingVoiceOver) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                            OutlinedButton(
                                onClick = {
                                    VoiceOverRecorder.stopAndDiscard()
                                    store.isRecordingVoiceOver = false
                                    store.voiceOverSeconds = 0.0
                                    elapsedSec = 0.0
                                },
                                modifier = Modifier.weight(1f).height(46.dp),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.borderDefault)
                            ) {
                                Text("Discard", color = palette.textPrimary, fontWeight = FontWeight.SemiBold)
                            }
                            Button(
                                onClick = {
                                    store.isRecordingVoiceOver = false
                                    val saved = VoiceOverRecorder.stopAndSave()
                                    store.voiceOverSeconds = 0.0
                                    elapsedSec = 0.0
                                    if (saved != null) {
                                        store.addVoiceOverClip(
                                            durationSec = saved.durationSec,
                                            filePath = saved.filePath,
                                            label = "Voice-Over ${store.formatTimecode(saved.durationSec)}"
                                        )
                                        store.showToast("Added voice-over (${store.formatTimecode(saved.durationSec)})")
                                        store.activeSheet = EditorSheet.NONE
                                    } else {
                                        store.showToast("Recording too short — hold longer")
                                    }
                                },
                                modifier = Modifier.weight(1.4f).height(46.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = palette.onDanger)
                            ) {
                                Text("Stop & Add", fontWeight = FontWeight.Bold)
                            }
                        }
                    } else {
                        Button(
                            onClick = {
                                val grantedNow = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                                if (grantedNow) {
                                    hasMicPerm = true
                                    startRecording()
                                } else {
                                    micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                }
                            },
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                        ) {
                            Icon(Icons.Outlined.Mic, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Record Voice-Over", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }

            // Section 3: Selected Clip Audio Mix (Volume, Fade In, Fade Out, Pan)
            val selAudioClip = store.selectedClip?.takeIf {
                it.kind == ClipKind.AUDIO || it.kind == ClipKind.VIDEO
            }
            if (selAudioClip != null) {
                Surface(
                    color = palette.surfaceRaised,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(0.75.dp, palette.borderDefault.copy(alpha = 0.6f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "CLIP AUDIO MIX",
                                color = palette.textMuted,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = 0.6.sp,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                "Reset",
                                color = palette.accentPrimary,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.clickable {
                                    store.updateSelectedAudioProps(volume = 1f, fadeInSec = 0f, fadeOutSec = 0f, pan = 0f)
                                }
                            )
                        }
                        val maxFade = selAudioClip.durationSec.toFloat().coerceIn(0.5f, 5f)
                        AudioMixSliderRow("Volume", "${(selAudioClip.volume * 100).toInt()}%", selAudioClip.volume, 0f..1.5f,
                            onChange = {
                                store.beginHistoryGesture()
                                store.updateSelectedAudioProps(volume = it, recordHistory = false)
                            },
                            onFinished = { store.commitHistoryGesture("Audio Volume") }
                        )
                        AudioMixSliderRow("Fade In", String.format(java.util.Locale.US, "%.1fs", selAudioClip.fadeInSec), selAudioClip.fadeInSec, 0f..maxFade,
                            onChange = {
                                store.beginHistoryGesture()
                                store.updateSelectedAudioProps(fadeInSec = it, recordHistory = false)
                            },
                            onFinished = { store.commitHistoryGesture("Audio Fade In") }
                        )
                        AudioMixSliderRow("Fade Out", String.format(java.util.Locale.US, "%.1fs", selAudioClip.fadeOutSec), selAudioClip.fadeOutSec, 0f..maxFade,
                            onChange = {
                                store.beginHistoryGesture()
                                store.updateSelectedAudioProps(fadeOutSec = it, recordHistory = false)
                            },
                            onFinished = { store.commitHistoryGesture("Audio Fade Out") }
                        )
                        val panLbl = when {
                            kotlin.math.abs(selAudioClip.pan) < 0.05f -> "Center"
                            selAudioClip.pan < 0f -> "L ${(kotlin.math.abs(selAudioClip.pan) * 100).toInt()}%"
                            else -> "R ${(selAudioClip.pan * 100).toInt()}%"
                        }
                        AudioMixSliderRow("Pan", panLbl, selAudioClip.pan, -1f..1f,
                            onChange = {
                                store.beginHistoryGesture()
                                store.updateSelectedAudioProps(pan = it, recordHistory = false)
                            },
                            onFinished = { store.commitHistoryGesture("Audio Pan") }
                        )
                    }
                }
            }

            // Section 4: Project Audio Assets (only real imported/recorded clips)
            if (binAudio.isNotEmpty()) {
                Text(
                    "Project Audio (${binAudio.size})",
                    color = palette.textMuted,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(top = 4.dp)
                )
                binAudio.forEach { item ->
                    Surface(
                        color = palette.surfaceRaised,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(item.name, color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(store.formatTimecode(item.durationSec), color = palette.textMuted, fontSize = 11.sp)
                            }
                            Button(
                                onClick = {
                                    store.importMediaAssets(
                                        listOf(MediaAsset(item.id, item.name, MediaKind.AUDIO, item.durationSec, "Audio", item.colorSeedHex)),
                                        asOverlay = false
                                    )
                                    store.activeSheet = EditorSheet.NONE
                                },
                                shape = RoundedCornerShape(9.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                            ) { Text("Add", fontSize = 12.sp, fontWeight = FontWeight.Bold) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AudioMixSliderRow(
    label: String,
    valueLabel: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    onChange: (Float) -> Unit,
    onFinished: () -> Unit = {}
) {
    val palette = LocalClypraPalette.current
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label, color = palette.textPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Text(valueLabel, color = palette.accentPrimary, fontSize = 11.sp, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace, fontWeight = FontWeight.Bold)
        }
        androidx.compose.material3.Slider(
            value = value.coerceIn(range.start, range.endInclusive),
            onValueChange = onChange,
            onValueChangeFinished = onFinished,
            valueRange = range,
            colors = SliderDefaults.colors(
                thumbColor = palette.accentPrimary,
                activeTrackColor = palette.accentPrimary,
                inactiveTrackColor = palette.borderDefault,
                activeTickColor = Color.Transparent,
                inactiveTickColor = Color.Transparent
            )
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FiltersEffectsSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val target = store.selectedClip ?: store.activeProject?.clips?.firstOrNull {
        it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE
    }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var adj by remember(
        target?.id,
        target?.exposure,
        target?.contrast,
        target?.saturation,
        target?.brightness,
        target?.temperature,
        target?.tint,
        target?.vignette,
        target?.grainIntensity
    ) {
        mutableStateOf(
            ColorAdjustState(
                exposure = target?.exposure ?: 0f,
                contrast = target?.contrast ?: 1f,
                saturation = target?.saturation ?: 1f,
                brightness = target?.brightness ?: 0f,
                temperature = target?.temperature ?: 0f,
                tint = target?.tint ?: 0f,
                vignette = target?.vignette ?: 0f,
                grainIntensity = target?.grainIntensity ?: 0f
            )
        )
    }
    val presets = listOf("None", "Cinematic", "Warm", "Cool", "B&W")
    val effects = listOf("None", "Blur", "Glow", "Grain")
    val glassBg = if (palette.isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = palette.surfaceCard,
        dragHandle = { SheetDragHandlePill() },
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet)
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 18.dp)
                .padding(bottom = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Filters, Color & Effects",
                    color = palette.textPrimary,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                Box(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(palette.accentPrimary.copy(alpha = 0.14f))
                        .clickable {
                            adj = ColorAdjustState()
                            store.updateSelectedColorAndEffect(
                                filterPreset = "None",
                                exposure = 0f,
                                contrast = 1f,
                                saturation = 1f,
                                temperature = 0f,
                                tint = 0f,
                                brightness = 0f,
                                vignette = 0f,
                                grainIntensity = 0f,
                                effectKind = "None"
                            )
                        }
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Reset", color = palette.accentPrimary, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                }
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = androidx.compose.ui.res.painterResource(ClypraIcons.Close),
                        contentDescription = "Close",
                        tint = palette.textPrimary,
                        modifier = Modifier.size(14.dp)
                    )
                }
            }
            if (target == null) {
                Surface(
                    color = palette.accentPrimary.copy(alpha = 0.12f),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        "Import a video or image clip to adjust color & effects.",
                        color = palette.textPrimary,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(10.dp)
                    )
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                presets.forEach { p ->
                    val active = (target?.filterPreset ?: "None") == p
                    Surface(
                        color = if (active) palette.accentPrimary else palette.surfaceRaised,
                        shape = RoundedCornerShape(9.dp),
                        modifier = Modifier
                            .weight(1f)
                            .height(32.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .clickable(enabled = target != null) {
                                store.updateSelectedColorAndEffect(filterPreset = p)
                            }
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                p,
                                color = if (active) palette.accentOnPrimary else palette.textPrimary,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 300.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                ColorAdjustSliderRow("Exposure", String.format(java.util.Locale.US, "%.2f EV", adj.exposure), adj.exposure, -1.5f..1.5f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(exposure = it); store.updateSelectedColorAndEffect(exposure = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Exposure") })
                ColorAdjustSliderRow("Contrast", String.format(java.util.Locale.US, "%.2f", adj.contrast), adj.contrast, 0.4f..1.8f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(contrast = it); store.updateSelectedColorAndEffect(contrast = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Contrast") })
                ColorAdjustSliderRow("Saturation", String.format(java.util.Locale.US, "%.2f", adj.saturation), adj.saturation, 0f..2f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(saturation = it); store.updateSelectedColorAndEffect(saturation = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Saturation") })
                ColorAdjustSliderRow("Brightness", String.format(java.util.Locale.US, "%+.2f", adj.brightness), adj.brightness, -1f..1f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(brightness = it); store.updateSelectedColorAndEffect(brightness = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Brightness") })
                ColorAdjustSliderRow("Temperature", String.format(java.util.Locale.US, "%+.2f", adj.temperature), adj.temperature, -1f..1f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(temperature = it); store.updateSelectedColorAndEffect(temperature = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Temperature") })
                ColorAdjustSliderRow("Tint", String.format(java.util.Locale.US, "%+.2f", adj.tint), adj.tint, -1f..1f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(tint = it); store.updateSelectedColorAndEffect(tint = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Tint") })
                ColorAdjustSliderRow("Vignette", "${(adj.vignette * 100).toInt()}%", adj.vignette, 0f..1f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(vignette = it); store.updateSelectedColorAndEffect(vignette = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Vignette") })
                ColorAdjustSliderRow("Grain", "${(adj.grainIntensity * 100).toInt()}%", adj.grainIntensity, 0f..1f, target != null,
                    onChange = { store.beginHistoryGesture(); adj = adj.copy(grainIntensity = it); store.updateSelectedColorAndEffect(grainIntensity = it, recordHistory = false) },
                    onFinished = { store.commitHistoryGesture("Adjust Grain") })
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                effects.forEach { e ->
                    val active = (target?.effectKind ?: "None") == e
                    Surface(
                        color = if (active) palette.accentPrimary else palette.surfaceRaised,
                        shape = RoundedCornerShape(9.dp),
                        modifier = Modifier
                            .weight(1f)
                            .height(32.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .clickable(enabled = target != null) {
                                store.updateSelectedColorAndEffect(effectKind = e)
                            }
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                e,
                                color = if (active) palette.accentOnPrimary else palette.textPrimary,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
        }
    }
}

private data class ColorAdjustState(
    val exposure: Float = 0f,
    val contrast: Float = 1f,
    val saturation: Float = 1f,
    val brightness: Float = 0f,
    val temperature: Float = 0f,
    val tint: Float = 0f,
    val vignette: Float = 0f,
    val grainIntensity: Float = 0f
)

@Composable
private fun ColorAdjustSliderRow(
    label: String,
    valueText: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    enabled: Boolean,
    onChange: (Float) -> Unit,
    onFinished: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(label, color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Text(valueText, color = palette.accentPrimary, fontSize = 10.5.sp, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
        }
        androidx.compose.material3.Slider(
            value = value.coerceIn(range.start, range.endInclusive),
            onValueChange = onChange,
            onValueChangeFinished = onFinished,
            enabled = enabled,
            valueRange = range,
            colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent)
        )
    }
}
