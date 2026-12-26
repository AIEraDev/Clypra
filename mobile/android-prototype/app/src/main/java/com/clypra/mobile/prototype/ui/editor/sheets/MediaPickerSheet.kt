package com.clypra.mobile.prototype.ui.editor.sheets

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.platform.DeviceGalleryItem
import com.clypra.mobile.prototype.platform.DeviceGalleryRepository
import com.clypra.mobile.prototype.platform.GalleryAccessLevel
import com.clypra.mobile.prototype.platform.RealMediaImporter
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private enum class MediaSheetMode(val label: String) { BIN("Project Bin"), RECENTS("Device Recents") }
private enum class GalleryTab(val label: String) { ALL("All"), VIDEOS("Videos"), PHOTOS("Photos") }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MediaPickerModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val hairline = if (isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val binAssets = store.activeProject?.resolvedBinAssets.orEmpty()
    var sheetMode by remember { mutableStateOf(if (binAssets.isNotEmpty()) MediaSheetMode.BIN else MediaSheetMode.RECENTS) }
    var access by remember { mutableStateOf(DeviceGalleryRepository.checkAccess(context)) }
    var galleryItems by remember { mutableStateOf<List<DeviceGalleryItem>>(emptyList()) }
    var isLoading by remember { mutableStateOf(false) }
    var isImporting by remember { mutableStateOf(false) }
    val pagerState = rememberPagerState(initialPage = 0, pageCount = { GalleryTab.entries.size })
    val activeTab = GalleryTab.entries[pagerState.currentPage]
    val selected = remember { mutableStateListOf<DeviceGalleryItem>() }

    suspend fun reloadGallery() {
        access = DeviceGalleryRepository.checkAccess(context)
        if (access != GalleryAccessLevel.DENIED) {
            isLoading = true
            galleryItems = withContext(Dispatchers.IO) { DeviceGalleryRepository.queryRecent(context) }
            isLoading = false
        }
    }

    val permLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        scope.launch { reloadGallery() }
    }

    val filesPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            isImporting = true
            scope.launch {
                val imported = withContext(Dispatchers.IO) { RealMediaImporter.importUris(context, uris) }
                isImporting = false
                if (imported.isNotEmpty()) {
                    store.importMediaAssets(imported, store.pendingImportAsOverlay)
                    store.showToast("Imported ${imported.size} file(s)")
                } else {
                    store.showToast("Could not read selected file(s)")
                }
            }
        }
    }

    LaunchedEffect(Unit) {
        // Never auto-popup the native OS selector over our custom gallery;
        // load immediately when FULL or PARTIAL, or show our clean Allow Access card when DENIED.
        reloadGallery()
    }

    // Automatically re-query MediaStore when returning from App Settings (e.g. after switching to "Allow all")
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                scope.launch { reloadGallery() }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val filteredCount = remember(galleryItems, activeTab) {
        when (activeTab) {
            GalleryTab.ALL -> galleryItems.size
            GalleryTab.VIDEOS -> galleryItems.count { it.isVideo }
            GalleryTab.PHOTOS -> galleryItems.count { !it.isVideo }
        }
    }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() },
        contentWindowInsets = { WindowInsets(0, 0, 0, 0) },
        modifier = Modifier.fillMaxSize().statusBarsPadding()
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
        ) {
            // Top bar: Close · Recents · Files fallback
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 16.dp, end = 12.dp, top = 2.dp, bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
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
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        if (store.pendingImportAsOverlay) "Add Overlay" else "Media",
                        color = palette.textPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold
                    )
                    if (sheetMode == MediaSheetMode.BIN) {
                        Text(
                            "${binAssets.size} in bin",
                            color = palette.textMuted,
                            fontSize = 11.sp
                        )
                    } else if (access != GalleryAccessLevel.DENIED) {
                        Text(
                            "$filteredCount items",
                            color = palette.textMuted,
                            fontSize = 11.sp
                        )
                    }
                }
                TextButton(
                    onClick = { filesPicker.launch(arrayOf("video/*", "image/*", "audio/*")) }
                ) {
                    Text("Files", color = palette.accentPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                }
            }

            // Top-level mode switcher: Project Bin | Device Recents (desktop MediaTab parity)
            Surface(
                color = if (isDark) palette.surfaceRaised else Color(0xFFF1F5F9),
                shape = RoundedCornerShape(11.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .height(38.dp)
            ) {
                Row(Modifier.fillMaxSize().padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    MediaSheetMode.entries.forEach { mode ->
                        val active = sheetMode == mode
                        val label = if (mode == MediaSheetMode.BIN) "Project Bin (${binAssets.size})" else mode.label
                        Surface(
                            color = if (active) palette.textPrimary else Color.Transparent,
                            shape = RoundedCornerShape(9.dp),
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(9.dp))
                                .clickable { sheetMode = mode }
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    label,
                                    color = if (active) palette.bgCanvas else palette.textMuted,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
                                )
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(10.dp))

            if (sheetMode == MediaSheetMode.BIN) {
                ProjectBinSection(store = store) {
                    sheetMode = MediaSheetMode.RECENTS
                }
            } else {
            // 3-segment All / Videos / Photos switcher
            Surface(
                color = if (isDark) palette.surfaceRaised else Color(0xFFF1F5F9),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .height(36.dp)
            ) {
                Row(Modifier.fillMaxSize().padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    GalleryTab.entries.forEachIndexed { pageIdx, tab ->
                        val active = activeTab == tab
                        Surface(
                            color = if (active) (if (isDark) palette.surfaceCard else Color.White) else Color.Transparent,
                            shape = RoundedCornerShape(8.dp),
                            shadowElevation = if (active && !isDark) 1.dp else 0.dp,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    scope.launch { pagerState.animateScrollToPage(pageIdx) }
                                }
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    tab.label,
                                    color = if (active) palette.textPrimary else palette.textMuted,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                                )
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(10.dp))

            // Partial Access Banner (Android 14+)
            if (access == GalleryAccessLevel.PARTIAL) {
                Surface(
                    color = palette.warning.copy(alpha = 0.14f),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 8.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            "Limited access · grant Allow all in Settings to load all device media",
                            color = palette.textPrimary,
                            fontSize = 11.5.sp,
                            modifier = Modifier.weight(1f)
                        )
                        Text(
                            "Select More",
                            color = palette.textMuted,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.clickable {
                                permLauncher.launch(DeviceGalleryRepository.requiredPermissions())
                            }
                        )
                        Text(
                            "Allow All",
                            color = palette.accentPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.clickable {
                                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                                    data = Uri.fromParts("package", context.packageName, null)
                                }
                                context.startActivity(intent)
                            }
                        )
                    }
                }
            }

            // Body: Denied / Loading / Empty / 3-col Real Thumbnail Grid
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when {
                    access == GalleryAccessLevel.DENIED -> {
                        Column(
                            modifier = Modifier.align(Alignment.Center).padding(28.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Box(
                                modifier = Modifier.size(56.dp).clip(RoundedCornerShape(16.dp)).background(palette.accentPrimary.copy(alpha = 0.14f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(painterResource(ClypraIcons.LaunchImportMedia), contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(26.dp))
                            }
                            Text("Allow Gallery Access", color = palette.textPrimary, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                            Text(
                                "Grant photo & video access to browse your Recents here, or use Files to pick items without permission.",
                                color = palette.textMuted,
                                fontSize = 12.5.sp
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Button(
                                    onClick = { permLauncher.launch(DeviceGalleryRepository.requiredPermissions()) },
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                                ) { Text("Allow Access", fontWeight = FontWeight.SemiBold) }
                                Surface(
                                    color = palette.surfaceRaised,
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier
                                        .height(40.dp)
                                        .clip(RoundedCornerShape(10.dp))
                                        .clickable { filesPicker.launch(arrayOf("video/*", "image/*", "audio/*")) }
                                ) {
                                    Box(Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                                        Text("Open Files", color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                    }
                                }
                            }
                        }
                    }
                    isLoading -> {
                        CircularProgressIndicator(color = palette.accentPrimary, modifier = Modifier.align(Alignment.Center))
                    }
                    else -> {
                        HorizontalPager(
                            state = pagerState,
                            modifier = Modifier.fillMaxSize()
                        ) { page ->
                            val tab = GalleryTab.entries[page]
                            val pageItems = remember(galleryItems, tab) {
                                when (tab) {
                                    GalleryTab.ALL -> galleryItems
                                    GalleryTab.VIDEOS -> galleryItems.filter { it.isVideo }
                                    GalleryTab.PHOTOS -> galleryItems.filter { !it.isVideo }
                                }
                            }
                            if (pageItems.isEmpty()) {
                                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                    Column(
                                        modifier = Modifier.padding(28.dp),
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                        verticalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        Text("No ${tab.label.lowercase()} found", color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                                        Text("Record a clip or tap Files to browse storage.", color = palette.textMuted, fontSize = 12.sp)
                                    }
                                }
                            } else {
                                LazyVerticalGrid(
                                    columns = GridCells.Fixed(3),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                    modifier = Modifier.fillMaxSize()
                                ) {
                                    items(pageItems, key = { "${tab.name}-${it.id}" }) { item ->
                                        val orderIndex = selected.indexOf(item)
                                        RealGalleryTile(
                                            item = item,
                                            orderNumber = if (orderIndex >= 0) orderIndex + 1 else null,
                                            onClick = {
                                                if (orderIndex >= 0) selected.removeAt(orderIndex) else selected.add(item)
                                            }
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Sticky Bottom Selection Tray (compact, no extra bottom safe-area inset)
            HorizontalDivider(thickness = 0.5.dp, color = hairline)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(if (isDark) palette.surfaceCard else Color.White)
                    .padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (selected.isEmpty()) {
                        Text("Tap clips to set drop order", color = palette.textMuted, fontSize = 12.5.sp)
                    } else {
                        selected.forEachIndexed { idx, item ->
                            SelectedMiniThumb(item = item, number = idx + 1) {
                                selected.remove(item)
                            }
                        }
                    }
                }
                // Save to Project Bin without dumping full raw clip to timeline
                Box(
                    modifier = Modifier
                        .height(42.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.surfaceRaised)
                        .clickable(enabled = selected.isNotEmpty() && !isImporting) {
                            isImporting = true
                            val chosenUris = selected.map { it.uri }
                            scope.launch {
                                val imported = withContext(Dispatchers.IO) { RealMediaImporter.importUris(context, chosenUris) }
                                isImporting = false
                                selected.clear()
                                if (imported.isNotEmpty()) {
                                    store.saveAssetsToBin(imported)
                                    sheetMode = MediaSheetMode.BIN
                                } else {
                                    store.showToast("Could not save selected media")
                                }
                            }
                        }
                        .padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        "Bin",
                        color = if (selected.isEmpty()) palette.textMuted else palette.textPrimary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                if (selected.size == 1 && selected[0].isVideo) {
                    Box(
                        modifier = Modifier
                            .height(42.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(palette.accentPrimary.copy(alpha = 0.15f))
                            .clickable(enabled = !isImporting) {
                                isImporting = true
                                val chosenUris = selected.map { it.uri }
                                scope.launch {
                                    val imported = withContext(Dispatchers.IO) { RealMediaImporter.importUris(context, chosenUris) }
                                    isImporting = false
                                    selected.clear()
                                    val first = imported.firstOrNull()
                                    if (first != null) {
                                        store.saveAssetsToBin(listOf(first), showConfirmation = false)
                                        store.sourceRangeAsset = com.clypra.mobile.prototype.model.ProjectMediaAsset(
                                            id = first.id,
                                            name = first.name,
                                            kind = first.kind,
                                            durationSec = first.durationSec,
                                            aspectLabel = first.aspectLabel,
                                            colorSeedHex = first.colorSeedHex
                                        )
                                    } else {
                                        store.showToast("Could not open clip for trimming")
                                    }
                                }
                            }
                            .padding(horizontal = 12.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text("Trim", color = palette.accentPrimary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    }
                }

                Button(
                    enabled = selected.isNotEmpty() && !isImporting,
                    shape = RoundedCornerShape(10.dp),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    contentPadding = PaddingValues(horizontal = 18.dp, vertical = 0.dp),
                    modifier = Modifier.height(42.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                    onClick = {
                        isImporting = true
                        val chosenUris = selected.map { it.uri }
                        scope.launch {
                            val imported = withContext(Dispatchers.IO) { RealMediaImporter.importUris(context, chosenUris) }
                            isImporting = false
                            if (imported.isNotEmpty()) {
                                store.importMediaAssets(imported, store.pendingImportAsOverlay)
                                store.showToast("Added ${imported.size} clip(s)")
                            } else {
                                store.showToast("Could not import selected media")
                            }
                        }
                    }
                ) {
                    Text(
                        if (isImporting) "Adding…" else if (selected.isEmpty()) "Add" else "Add (${selected.size})",
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
            } // end else (RECENTS)
        }
    }

    store.sourceRangeAsset?.let { rangeAsset ->
        SourceRangeModalSheet(
            store = store,
            asset = rangeAsset,
            onDismiss = { store.sourceRangeAsset = null }
        )
    }
}

@Composable
private fun RealGalleryTile(
    item: DeviceGalleryItem,
    orderNumber: Int?,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val context = LocalContext.current
    var bitmap by remember(item.id) { mutableStateOf<Bitmap?>(null) }

    LaunchedEffect(item.id) {
        bitmap = withContext(Dispatchers.IO) { DeviceGalleryRepository.loadThumbnail(context, item) }
    }

    val isSelected = orderNumber != null
    Box(
        modifier = Modifier
            .aspectRatio(1f)
            .clip(RoundedCornerShape(8.dp))
            .background(Color(0xFF1A222C))
            .then(
                if (isSelected) Modifier.border(2.dp, palette.accentPrimary, RoundedCornerShape(8.dp))
                else Modifier
            )
            .clickable(onClick = onClick)
    ) {
        val bmp = bitmap
        if (bmp != null) {
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = item.displayName,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        }
        // Subtle scrim for legibility
        Box(
            Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(Color.Black.copy(alpha = 0.25f), Color.Transparent, Color.Black.copy(alpha = 0.45f))
                    )
                )
        )
        // Top-left format pill
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(5.dp)
                .background(Color.Black.copy(alpha = 0.56f), RoundedCornerShape(4.dp))
                .padding(horizontal = 4.dp, vertical = 1.dp)
        ) {
            Text(
                item.formatTag,
                color = Color.White,
                style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 8.5.sp, fontWeight = FontWeight.Bold)
            )
        }
        // Top-right numbered multi-select badge
        Box(
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(5.dp)
                .size(22.dp)
                .clip(CircleShape)
                .background(if (isSelected) palette.accentPrimary else Color.Black.copy(alpha = 0.36f))
                .border(
                    width = if (isSelected) 0.dp else 1.25.dp,
                    color = if (isSelected) Color.Transparent else Color.White.copy(alpha = 0.8f),
                    shape = CircleShape
                ),
            contentAlignment = Alignment.Center
        ) {
            if (orderNumber != null) {
                Text(
                    "$orderNumber",
                    color = palette.accentOnPrimary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
        // Bottom-right duration pill for videos
        if (item.isVideo) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(5.dp)
                    .background(Color.Black.copy(alpha = 0.68f), RoundedCornerShape(4.dp))
                    .padding(horizontal = 5.dp, vertical = 1.5.dp)
            ) {
                Text(
                    DeviceGalleryRepository.formatDuration(item.durationSec),
                    color = Color.White,
                    style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 9.sp, fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum")
                )
            }
        }
    }
}

@Composable
private fun SelectedMiniThumb(item: DeviceGalleryItem, number: Int, onRemove: () -> Unit) {
    val palette = LocalClypraPalette.current
    val context = LocalContext.current
    var bitmap by remember(item.id) { mutableStateOf<Bitmap?>(null) }

    LaunchedEffect(item.id) {
        bitmap = withContext(Dispatchers.IO) { DeviceGalleryRepository.loadThumbnail(context, item) }
    }

    Box(
        modifier = Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(7.dp))
            .background(Color(0xFF1A222C))
            .border(1.5.dp, palette.accentPrimary, RoundedCornerShape(7.dp))
            .clickable(onClick = onRemove)
    ) {
        bitmap?.let {
            Image(
                bitmap = it.asImageBitmap(),
                contentDescription = item.displayName,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        }
        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .background(palette.accentPrimary, RoundedCornerShape(topStart = 4.dp))
                .padding(horizontal = 3.dp)
        ) {
            Text("$number", color = palette.accentOnPrimary, fontSize = 8.5.sp, fontWeight = FontWeight.Bold)
        }
    }
}
