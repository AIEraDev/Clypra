package com.clypra.mobile.prototype.ui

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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaPickerModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val selected = remember { mutableStateListOf<MediaAsset>() }
    var filter by remember { mutableStateOf<MediaKind?>(null) }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard
    ) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text(
                if (store.pendingImportAsOverlay) "Add Overlay Media" else "Import Media",
                color = palette.textPrimary,
                fontWeight = FontWeight.Bold
            )

            if (!store.scenario.permissionsGranted) {
                Surface(
                    color = palette.surfaceRaised,
                    shape = RoundedCornerShape(ClypraRadius.md),
                    border = BorderStroke(1.dp, palette.warning)
                ) {
                    Column(Modifier.padding(ClypraSpacing.lg), horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = palette.warning)
                        Spacer(Modifier.height(ClypraSpacing.sm))
                        Text("Photo Library Access Denied", color = palette.textPrimary, fontWeight = FontWeight.Bold)
                        Text("Grant access in Settings to pick your own videos and photos, or load sample media.", color = palette.textMuted)
                        Spacer(Modifier.height(ClypraSpacing.md))
                        Row(horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
                            Button(
                                onClick = { store.scenario = store.scenario.copy(permissionsGranted = true) },
                                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                            ) { Text("Allow Access") }
                            OutlinedButton(onClick = {
                                store.importMediaAssets(listOf(DummyFixtures.mediaLibrary.first()), store.pendingImportAsOverlay)
                            }) { Text("Use Sample") }
                        }
                    }
                }
                Spacer(Modifier.height(ClypraSpacing.lg))
                return@ModalBottomSheet
            }

            if (store.scenario.limitedPhotoAccess) {
                Surface(
                    color = palette.surfaceRaised,
                    shape = RoundedCornerShape(ClypraRadius.sm),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(Modifier.padding(ClypraSpacing.sm), verticalAlignment = Alignment.CenterVertically) {
                        Text("Showing selected photos only", color = palette.textMuted, modifier = Modifier.weight(1f))
                        TextButton(onClick = {
                            store.scenario = store.scenario.copy(limitedPhotoAccess = false)
                            store.showToast("Full library unlocked")
                        }) { Text("Select More") }
                    }
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                listOf(null to "All", MediaKind.VIDEO to "Video", MediaKind.IMAGE to "Photos", MediaKind.AUDIO to "Audio").forEach { (k, lbl) ->
                    val active = filter == k
                    Surface(
                        color = if (active) palette.accentPrimary else palette.surfaceRaised,
                        shape = RoundedCornerShape(ClypraRadius.pill),
                        modifier = Modifier.clip(RoundedCornerShape(ClypraRadius.pill)).clickable { filter = k }
                    ) {
                        Text(
                            lbl,
                            color = if (active) palette.accentOnPrimary else palette.textPrimary,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                        )
                    }
                }
            }

            val items = DummyFixtures.mediaLibrary.filter { filter == null || it.kind == filter }
            LazyVerticalGrid(
                columns = GridCells.Fixed(3),
                modifier = Modifier.height(230.dp),
                horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm),
                verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)
            ) {
                items(items, key = { it.id }) { asset ->
                    val idx = selected.indexOf(asset)
                    Box(
                        modifier = Modifier
                            .height(82.dp)
                            .clip(RoundedCornerShape(ClypraRadius.sm))
                            .background(Color(asset.colorSeedHex))
                            .clickable {
                                if (idx >= 0) selected.removeAt(idx) else selected.add(asset)
                            }
                            .padding(6.dp)
                    ) {
                        Text(
                            asset.name,
                            color = Color.White,
                            fontSize = 10.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.align(Alignment.BottomStart)
                        )
                        Text(
                            if (asset.isCorrupt) "ERR" else asset.aspectLabel,
                            color = if (asset.isCorrupt) palette.warning else Color.White.copy(alpha = 0.85f),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.align(Alignment.TopStart)
                        )
                        if (idx >= 0) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .size(22.dp)
                                    .clip(CircleShape)
                                    .background(palette.accentPrimary),
                                contentAlignment = Alignment.Center
                            ) {
                                Text("${idx + 1}", color = palette.accentOnPrimary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }

            Button(
                enabled = selected.isNotEmpty(),
                onClick = { store.importMediaAssets(selected.toList(), store.pendingImportAsOverlay) },
                modifier = Modifier.fillMaxWidth().height(48.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
            ) {
                Text(if (store.pendingImportAsOverlay) "Add ${selected.size} Overlay(s)" else "Add ${selected.size} Clip(s)")
            }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TextTemplatesSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    var text by remember { mutableStateOf("") }
    var style by remember { mutableStateOf("Bold Title") }
    val styles = listOf("Plain", "Bold Title", "Lower Third", "Neon Glow", "Outline", "Caption Box")

    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Add Text & Templates", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = { Text("Enter title or lower-third text") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                styles.take(3).forEach { s ->
                    StyleChip(s, style == s, Modifier.weight(1f)) { style = s }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                styles.drop(3).forEach { s ->
                    StyleChip(s, style == s, Modifier.weight(1f)) { style = s }
                }
            }
            Button(
                enabled = text.trim().isNotEmpty(),
                onClick = { store.addTextOrCaption(text, style, isCaption = false) },
                modifier = Modifier.fillMaxWidth().height(48.dp),
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
            ) { Text("Add to Timeline") }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@Composable
private fun StyleChip(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (selected) palette.accentPrimary.copy(alpha = 0.18f) else palette.surfaceRaised,
        shape = RoundedCornerShape(ClypraRadius.sm),
        border = BorderStroke(1.dp, if (selected) palette.accentPrimary else palette.borderDefault),
        modifier = modifier.height(44.dp).clip(RoundedCornerShape(ClypraRadius.sm)).clickable(onClick = onClick)
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(label, color = if (selected) palette.accentPrimary else palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptionsSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    var manualCaption by remember { mutableStateOf("") }

    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Captions", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            if (!store.scenario.isOnline) {
                Surface(color = palette.surfaceRaised, shape = RoundedCornerShape(ClypraRadius.sm), border = BorderStroke(1.dp, palette.warning)) {
                    Row(Modifier.padding(ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WifiOff, contentDescription = null, tint = palette.warning)
                        Spacer(Modifier.width(ClypraSpacing.sm))
                        Text("Offline — Auto Captions unavailable. Add manual captions below.", color = palette.textPrimary, fontSize = 12.sp)
                    }
                }
            } else {
                Button(
                    onClick = {
                        store.addTextOrCaption("Auto-transcribed subtitle line", "Caption Box", isCaption = true)
                    },
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                ) { Text("Generate Auto Captions") }
            }
            OutlinedTextField(
                value = manualCaption,
                onValueChange = { manualCaption = it },
                placeholder = { Text("Or type manual subtitle…") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedButton(
                enabled = manualCaption.trim().isNotEmpty(),
                onClick = { store.addTextOrCaption(manualCaption, "Caption Box", isCaption = true) },
                modifier = Modifier.fillMaxWidth().height(48.dp)
            ) { Text("Add Manual Caption") }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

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

    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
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
    var exposure by remember(target?.id) { mutableStateOf(target?.exposure ?: 0f) }
    var contrast by remember(target?.id) { mutableStateOf(target?.contrast ?: 1f) }
    val presets = listOf("None", "Cinematic", "Warm", "Cool", "B&W")
    val effects = listOf("None", "Blur", "Glow", "Grain")

    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("Filters, Color & Effects", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                presets.forEach { p ->
                    StyleChip(p, target?.filterPreset == p, Modifier.weight(1f)) {
                        store.updateSelectedColorAndEffect(filterPreset = p)
                    }
                }
            }
            Text("Exposure (${String.format("%.2f", exposure)})", color = palette.textMuted, fontSize = 12.sp)
            Slider(value = exposure, onValueChange = { exposure = it }, valueRange = -1f..1f, onValueChangeFinished = {
                store.updateSelectedColorAndEffect(exposure = exposure)
            })
            Text("Contrast (${String.format("%.2f", contrast)})", color = palette.textMuted, fontSize = 12.sp)
            Slider(value = contrast, onValueChange = { contrast = it }, valueRange = 0.5f..1.5f, onValueChangeFinished = {
                store.updateSelectedColorAndEffect(contrast = contrast)
            })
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogBrowserModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val kind = store.activeCatalogKind
    val result = remember(kind, store.scenario.isOnline) { store.fetchCatalog(kind) }
    var selectedCategory by remember(kind) { mutableStateOf("All") }
    val categories = remember(result.items) { listOf("All") + result.items.map { it.category }.distinct() }
    val filtered = result.items.filter { selectedCategory == "All" || it.category == selectedCategory }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false)

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = palette.surfaceCard,
        modifier = Modifier
            .statusBarsPadding()
            .fillMaxHeight(0.96f)
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .navigationBarsPadding()
                .padding(horizontal = ClypraSpacing.lg, vertical = ClypraSpacing.sm),
            verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(kind.displayName, color = palette.textPrimary, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                Text(
                    if (result.isFromOfflineCache) "Offline Cache" else "Live Catalog",
                    color = if (result.isFromOfflineCache) palette.warning else palette.success,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            // Switch between all remote catalogs quickly
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)
            ) {
                listOf(
                    com.clypra.mobile.prototype.model.CatalogKind.FILTER to "Filters",
                    com.clypra.mobile.prototype.model.CatalogKind.VIDEO_EFFECT to "FX",
                    com.clypra.mobile.prototype.model.CatalogKind.TRANSITION to "Trans",
                    com.clypra.mobile.prototype.model.CatalogKind.STICKER to "Stick",
                    com.clypra.mobile.prototype.model.CatalogKind.TEXT_TEMPLATE to "Tmpl"
                ).forEach { (k, lbl) ->
                    StyleChip(lbl, kind == k, Modifier.weight(1f)) { store.activeCatalogKind = k }
                }
            }

            if (result.isFromOfflineCache && result.message != null) {
                Surface(
                    color = palette.surfaceRaised,
                    shape = RoundedCornerShape(ClypraRadius.sm),
                    border = BorderStroke(1.dp, palette.warning)
                ) {
                    Row(Modifier.padding(ClypraSpacing.sm), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WifiOff, contentDescription = null, tint = palette.warning, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(ClypraSpacing.xs))
                        Text(result.message, color = palette.textPrimary, fontSize = 12.sp)
                    }
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                categories.forEach { cat ->
                    StyleChip(cat, selectedCategory == cat, Modifier.weight(1f)) { selectedCategory = cat }
                }
            }

            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                modifier = Modifier.fillMaxWidth().weight(1f),
                horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm),
                verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)
            ) {
                items(filtered, key = { it.id }) { item ->
                    val cached = store.catalogRepo.isCached(item.id)
                    Surface(
                        color = Color(item.colorSeedHex),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(0.75.dp, Color.White.copy(alpha = 0.14f)),
                        modifier = Modifier
                            .height(84.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable {
                                store.applyCatalogItem(item)
                                store.activeSheet = EditorSheet.NONE
                            }
                    ) {
                        Box(Modifier.padding(10.dp)) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopStart)
                                    .background(Color.Black.copy(alpha = 0.45f), RoundedCornerShape(4.dp))
                                    .padding(horizontal = 6.dp, vertical = 2.dp)
                            ) {
                                Text(
                                    if (item.isBuiltIn) "Built-in" else if (cached) "Cached · ${item.revisionId}" else "Cloud · ${item.revisionId}",
                                    color = Color.White.copy(alpha = 0.92f),
                                    fontSize = 9.5.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            Text(
                                item.title,
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 13.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.align(Alignment.BottomStart)
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TransformBlendSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val target = store.selectedClip ?: return
    var opacity by remember(target.id, target.opacity) { mutableStateOf(target.opacity) }
    val blendModes = listOf("Normal", "Multiply", "Screen", "Overlay")

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard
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
    ModalBottomSheet(onDismissRequest = { store.activeSheet = EditorSheet.NONE }, containerColor = palette.surfaceCard) {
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
