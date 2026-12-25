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
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import com.clypra.mobile.prototype.platform.RealMediaImporter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.clypra.mobile.prototype.ui.ClypraIcons

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaPickerModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val selected = remember { mutableStateListOf<MediaAsset>() }
    var filter by remember { mutableStateOf<MediaKind?>(null) }
    var isImporting by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val devicePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            isImporting = true
            scope.launch {
                val imported = withContext(Dispatchers.IO) {
                    RealMediaImporter.importUris(context, uris)
                }
                isImporting = false
                if (imported.isNotEmpty()) {
                    store.importMediaAssets(imported, store.pendingImportAsOverlay)
                    store.showToast("Imported ${imported.size} real file(s) for Rust engine")
                } else {
                    store.showToast("Could not read selected media file(s)")
                }
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        containerColor = palette.surfaceCard,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        dragHandle = { SheetDragHandlePill() }
    ) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text(
                if (store.pendingImportAsOverlay) "Add Overlay Media" else "Import Media",
                color = palette.textPrimary,
                fontWeight = FontWeight.Bold
            )

            Button(
                enabled = !isImporting,
                onClick = { devicePicker.launch(arrayOf("video/*", "image/*", "audio/*")) },
                modifier = Modifier.fillMaxWidth().height(46.dp),
                shape = RoundedCornerShape(10.dp),
                elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = palette.accentPrimary,
                    contentColor = palette.accentOnPrimary
                )
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.LaunchImportMedia),
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    if (isImporting) "Importing to Rust workspace…" else "Pick Real Media from Device",
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 13.5.sp
                )
            }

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
