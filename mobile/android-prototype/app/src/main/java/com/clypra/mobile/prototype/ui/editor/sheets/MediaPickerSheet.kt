package com.clypra.mobile.prototype.ui.editor.sheets

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCut
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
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

    val videosCount = remember(galleryItems) { galleryItems.count { it.isVideo } }
    val photosCount = remember(galleryItems) { galleryItems.count { !it.isVideo } }
    val filteredCount = remember(galleryItems, activeTab) {
        when (activeTab) {
            GalleryTab.ALL -> galleryItems.size
            GalleryTab.VIDEOS -> videosCount
            GalleryTab.PHOTOS -> photosCount
        }
    }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val sheetBg = if (isDark) palette.surfaceCard else Color.White
    val controlBg = if (isDark) Color.White.copy(alpha = 0.06f) else Color(0xFFF1F5F9)
    val activePillBg = if (isDark) Color.White.copy(alpha = 0.13f) else Color.White
    val hairlineStrong = if (isDark) Color.White.copy(alpha = 0.09f) else palette.borderDefault

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = sheetBg,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() },
        contentWindowInsets = { WindowInsets(0, 0, 0, 0) },
        modifier = Modifier.fillMaxSize().statusBarsPadding()
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Unified flagship header: Circular Close · Title + subtitle · Pill Files button
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .padding(top = 2.dp, bottom = 14.dp)
                    .height(44.dp)
            ) {
                Surface(
                    color = glassBg,
                    shape = CircleShape,
                    border = BorderStroke(0.5.dp, hairline),
                    modifier = Modifier
                        .align(Alignment.CenterStart)
                        .size(34.dp)
                        .clip(CircleShape)
                        .clickable { store.activeSheet = EditorSheet.NONE }
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            painterResource(ClypraIcons.Close),
                            contentDescription = "Close",
                            tint = palette.textPrimary,
                            modifier = Modifier.size(15.dp)
                        )
                    }
                }

                Column(
                    modifier = Modifier.align(Alignment.Center),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        if (store.pendingImportAsOverlay) "Add Overlay" else "Media",
                        color = palette.textPrimary,
                        fontSize = 16.5.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.2).sp
                    )
                    val subtitle = when {
                        sheetMode == MediaSheetMode.BIN ->
                            "${binAssets.size} ${if (binAssets.size == 1) "asset" else "assets"} in bin"
                        access != GalleryAccessLevel.DENIED ->
                            "$filteredCount ${if (filteredCount == 1) "item" else "items"}"
                        else -> "Library & files"
                    }
                    Text(subtitle, color = palette.textMuted, fontSize = 11.5.sp)
                }

                Surface(
                    color = controlBg,
                    shape = RoundedCornerShape(17.dp),
                    border = BorderStroke(0.5.dp, hairlineStrong),
                    modifier = Modifier
                        .align(Alignment.CenterEnd)
                        .height(34.dp)
                        .clip(RoundedCornerShape(17.dp))
                        .clickable { filesPicker.launch(arrayOf("video/*", "image/*", "audio/*")) }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(
                            painterResource(ClypraIcons.Folder),
                            contentDescription = null,
                            tint = palette.accentPrimary,
                            modifier = Modifier.size(13.5.dp)
                        )
                        Text(
                            "Files",
                            color = palette.textPrimary,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            // Primary Mode Switcher with calm sliding spring pill (no harsh white flash block)
            BoxWithConstraints(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .height(42.dp)
                    .clip(RoundedCornerShape(13.dp))
                    .background(controlBg)
                    .border(0.5.dp, hairline, RoundedCornerShape(13.dp))
                    .padding(3.5.dp)
            ) {
                val segW = maxWidth / 2f
                val targetX = if (sheetMode == MediaSheetMode.BIN) 0.dp else segW
                val pillOffset by animateDpAsState(
                    targetValue = targetX,
                    animationSpec = spring(dampingRatio = 0.86f, stiffness = 420f),
                    label = "mediaModePill"
                )
                Surface(
                    color = activePillBg,
                    shape = RoundedCornerShape(9.5.dp),
                    shadowElevation = if (isDark) 0.dp else 2.dp,
                    border = if (isDark) BorderStroke(0.5.dp, Color.White.copy(alpha = 0.12f)) else null,
                    modifier = Modifier
                        .offset(x = pillOffset)
                        .width(segW)
                        .fillMaxHeight()
                ) {}

                Row(modifier = Modifier.fillMaxSize()) {
                    MediaSheetMode.entries.forEach { mode ->
                        val active = sheetMode == mode
                        val labelColor by animateColorAsState(
                            targetValue = if (active) palette.textPrimary else palette.textMuted,
                            animationSpec = tween(180),
                            label = "mediaModeText"
                        )
                        Row(
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(9.5.dp))
                                .clickable(
                                    interactionSource = remember { MutableInteractionSource() },
                                    indication = null
                                ) { sheetMode = mode },
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.Center
                        ) {
                            Text(
                                mode.label,
                                color = labelColor,
                                fontSize = 13.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                            )
                            if (mode == MediaSheetMode.BIN) {
                                Spacer(Modifier.width(6.dp))
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .background(
                                            if (active) palette.accentPrimary.copy(alpha = 0.18f)
                                            else (if (isDark) Color.White.copy(alpha = 0.07f) else Color.Black.copy(alpha = 0.06f))
                                        )
                                        .padding(horizontal = 5.5.dp, vertical = 1.5.dp)
                                ) {
                                    Text(
                                        "${binAssets.size}",
                                        color = if (active) palette.accentPrimary else palette.textMuted,
                                        fontSize = 10.5.sp,
                                        fontWeight = FontWeight.Bold,
                                        style = TextStyle(fontFeatureSettings = "tnum")
                                    )
                                }
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(14.dp))

            // Smooth cross-fade + gentle slide between Project Bin and Device Recents
            AnimatedContent(
                targetState = sheetMode,
                transitionSpec = {
                    val forward = targetState == MediaSheetMode.RECENTS
                    (fadeIn(tween(200)) + slideInHorizontally(tween(240)) { w -> if (forward) w / 14 else -w / 14 })
                        .togetherWith(fadeOut(tween(150)) + slideOutHorizontally(tween(200)) { w -> if (forward) -w / 14 else w / 14 })
                },
                label = "mediaModeContent",
                modifier = Modifier.weight(1f).fillMaxWidth()
            ) { mode ->
                if (mode == MediaSheetMode.BIN) {
                    ProjectBinSection(store = store) {
                        sheetMode = MediaSheetMode.RECENTS
                    }
                } else {
                    Column(modifier = Modifier.fillMaxSize()) {
                        // Calm underline filter strip (eliminates stacked double-pill box clutter!)
                        BoxWithConstraints(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp)
                        ) {
                            val tabCount = GalleryTab.entries.size
                            val tabW = maxWidth / tabCount
                            val indicatorOffset by animateDpAsState(
                                targetValue = tabW * pagerState.currentPage + tabW * 0.2f,
                                animationSpec = spring(dampingRatio = 0.85f, stiffness = 440f),
                                label = "galleryUnderline"
                            )
                            Column {
                                Row(
                                    modifier = Modifier.fillMaxWidth().height(38.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    GalleryTab.entries.forEachIndexed { pageIdx, tab ->
                                        val active = activeTab == tab
                                        val count = when (tab) {
                                            GalleryTab.ALL -> galleryItems.size
                                            GalleryTab.VIDEOS -> videosCount
                                            GalleryTab.PHOTOS -> photosCount
                                        }
                                        val txtColor by animateColorAsState(
                                            targetValue = if (active) palette.textPrimary else palette.textMuted,
                                            animationSpec = tween(180),
                                            label = "galleryTabText"
                                        )
                                        Row(
                                            modifier = Modifier
                                                .weight(1f)
                                                .fillMaxHeight()
                                                .clickable(
                                                    interactionSource = remember { MutableInteractionSource() },
                                                    indication = null
                                                ) { scope.launch { pagerState.animateScrollToPage(pageIdx) } },
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.Center
                                        ) {
                                            Text(
                                                tab.label,
                                                color = txtColor,
                                                fontSize = 13.sp,
                                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                                            )
                                            if (access != GalleryAccessLevel.DENIED && galleryItems.isNotEmpty()) {
                                                Spacer(Modifier.width(4.dp))
                                                Text(
                                                    "$count",
                                                    color = if (active) palette.accentPrimary else palette.textMuted.copy(alpha = 0.65f),
                                                    fontSize = 11.sp,
                                                    fontWeight = FontWeight.Medium,
                                                    style = TextStyle(fontFeatureSettings = "tnum")
                                                )
                                            }
                                        }
                                    }
                                }
                                Box(Modifier.fillMaxWidth().height(2.5.dp)) {
                                    Box(
                                        Modifier
                                            .align(Alignment.BottomStart)
                                            .fillMaxWidth()
                                            .height(0.5.dp)
                                            .background(hairline)
                                    )
                                    Box(
                                        Modifier
                                            .offset(x = indicatorOffset)
                                            .width(tabW * 0.6f)
                                            .height(2.5.dp)
                                            .clip(RoundedCornerShape(2.dp))
                                            .background(palette.accentPrimary)
                                    )
                                }
                            }
                        }

                        // Partial Access Banner (Android 14+)
                        AnimatedVisibility(visible = access == GalleryAccessLevel.PARTIAL) {
                            Surface(
                                color = palette.warning.copy(alpha = 0.12f),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(0.5.dp, palette.warning.copy(alpha = 0.28f)),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp)
                                    .padding(top = 12.dp)
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    Text(
                                        "Limited library access · show all media in Settings",
                                        color = palette.textPrimary,
                                        fontSize = 11.5.sp,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Text(
                                        "More",
                                        color = palette.textMuted,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.clickable {
                                            permLauncher.launch(DeviceGalleryRepository.requiredPermissions())
                                        }
                                    )
                                    Text(
                                        "Settings",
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

                        // Body: Denied Card / Loading / Empty Card / 3-col Real Thumbnail Grid
                        Box(Modifier.weight(1f).fillMaxWidth()) {
                            when {
                                access == GalleryAccessLevel.DENIED -> {
                                    Box(
                                        modifier = Modifier.fillMaxSize().padding(horizontal = 24.dp),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Surface(
                                            color = if (isDark) Color.White.copy(alpha = 0.04f) else Color(0xFFF8FAFC),
                                            shape = RoundedCornerShape(20.dp),
                                            border = BorderStroke(0.5.dp, hairlineStrong),
                                            modifier = Modifier.widthIn(max = 340.dp).fillMaxWidth()
                                        ) {
                                            Column(
                                                modifier = Modifier.padding(horizontal = 24.dp, vertical = 28.dp),
                                                horizontalAlignment = Alignment.CenterHorizontally
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(60.dp)
                                                        .clip(RoundedCornerShape(18.dp))
                                                        .background(palette.accentPrimary.copy(alpha = 0.12f))
                                                        .border(1.dp, palette.accentPrimary.copy(alpha = 0.22f), RoundedCornerShape(18.dp)),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Icon(
                                                        painterResource(ClypraIcons.LaunchImportMedia),
                                                        contentDescription = null,
                                                        tint = palette.accentPrimary,
                                                        modifier = Modifier.size(26.dp)
                                                    )
                                                }
                                                Spacer(Modifier.height(18.dp))
                                                Text(
                                                    "Allow Gallery Access",
                                                    color = palette.textPrimary,
                                                    fontSize = 17.5.sp,
                                                    fontWeight = FontWeight.Bold,
                                                    letterSpacing = (-0.2).sp,
                                                    textAlign = TextAlign.Center
                                                )
                                                Spacer(Modifier.height(8.dp))
                                                Text(
                                                    "Grant photo and video access to browse your Recents here, or use Files to pick items without permission.",
                                                    color = palette.textMuted,
                                                    fontSize = 13.sp,
                                                    lineHeight = 19.sp,
                                                    textAlign = TextAlign.Center
                                                )
                                                Spacer(Modifier.height(22.dp))
                                                Row(
                                                    modifier = Modifier.fillMaxWidth(),
                                                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                                                ) {
                                                    Box(
                                                        modifier = Modifier
                                                            .weight(1f)
                                                            .height(44.dp)
                                                            .clip(RoundedCornerShape(12.dp))
                                                            .background(palette.accentPrimary)
                                                            .clickable { permLauncher.launch(DeviceGalleryRepository.requiredPermissions()) },
                                                        contentAlignment = Alignment.Center
                                                    ) {
                                                        Text(
                                                            "Allow Access",
                                                            color = palette.accentOnPrimary,
                                                            fontSize = 13.5.sp,
                                                            fontWeight = FontWeight.Bold
                                                        )
                                                    }
                                                    Box(
                                                        modifier = Modifier
                                                            .weight(1f)
                                                            .height(44.dp)
                                                            .clip(RoundedCornerShape(12.dp))
                                                            .background(controlBg)
                                                            .border(0.5.dp, hairlineStrong, RoundedCornerShape(12.dp))
                                                            .clickable { filesPicker.launch(arrayOf("video/*", "image/*", "audio/*")) },
                                                        contentAlignment = Alignment.Center
                                                    ) {
                                                        Text(
                                                            "Open Files",
                                                            color = palette.textPrimary,
                                                            fontSize = 13.5.sp,
                                                            fontWeight = FontWeight.SemiBold
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                isLoading -> {
                                    CircularProgressIndicator(
                                        color = palette.accentPrimary,
                                        strokeWidth = 2.5.dp,
                                        modifier = Modifier.size(30.dp).align(Alignment.Center)
                                    )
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
                                            Box(
                                                modifier = Modifier.fillMaxSize().padding(horizontal = 24.dp),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Surface(
                                                    color = if (isDark) Color.White.copy(alpha = 0.04f) else Color(0xFFF8FAFC),
                                                    shape = RoundedCornerShape(20.dp),
                                                    border = BorderStroke(0.5.dp, hairlineStrong),
                                                    modifier = Modifier.widthIn(max = 320.dp).fillMaxWidth()
                                                ) {
                                                    Column(
                                                        modifier = Modifier.padding(24.dp),
                                                        horizontalAlignment = Alignment.CenterHorizontally,
                                                        verticalArrangement = Arrangement.spacedBy(8.dp)
                                                    ) {
                                                        Text(
                                                            "No ${tab.label.lowercase()} found",
                                                            color = palette.textPrimary,
                                                            fontSize = 15.5.sp,
                                                            fontWeight = FontWeight.SemiBold
                                                        )
                                                        Text(
                                                            "Record a clip or tap Files to browse storage.",
                                                            color = palette.textMuted,
                                                            fontSize = 12.5.sp,
                                                            textAlign = TextAlign.Center
                                                        )
                                                    }
                                                }
                                            }
                                        } else {
                                            LazyVerticalGrid(
                                                columns = GridCells.Fixed(3),
                                                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp),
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

                        // Sticky Bottom Selection Tray (uniform 42dp heights, 11dp radius, safe-area inset)
                        HorizontalDivider(thickness = 0.5.dp, color = hairline)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(sheetBg)
                                .navigationBarsPadding()
                .imePadding()
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            AnimatedContent(
                                targetState = selected.isEmpty(),
                                transitionSpec = { fadeIn(tween(180)) togetherWith fadeOut(tween(140)) },
                                label = "selectionTray",
                                modifier = Modifier.weight(1f)
                            ) { empty ->
                                if (empty) {
                                    Text(
                                        "Tap clips to set drop order",
                                        color = palette.textMuted,
                                        fontSize = 12.5.sp
                                    )
                                } else {
                                    Row(
                                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        selected.forEachIndexed { idx, item ->
                                            SelectedMiniThumb(item = item, number = idx + 1) {
                                                selected.remove(item)
                                            }
                                        }
                                    }
                                }
                            }

                            val hasSel = selected.isNotEmpty() && !isImporting
                            Box(
                                modifier = Modifier
                                    .height(42.dp)
                                    .clip(RoundedCornerShape(11.dp))
                                    .background(controlBg)
                                    .border(0.5.dp, hairlineStrong, RoundedCornerShape(11.dp))
                                    .clickable(enabled = hasSel) {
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
                                    .padding(horizontal = 14.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    "Bin",
                                    color = if (hasSel) palette.textPrimary else palette.textMuted.copy(alpha = 0.55f),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }

                            AnimatedVisibility(
                                visible = selected.size == 1 && selected[0].isVideo,
                                enter = fadeIn(tween(180)) + expandHorizontally(tween(200)),
                                exit = fadeOut(tween(140)) + shrinkHorizontally(tween(180))
                            ) {
                                Box(
                                    modifier = Modifier
                                        .height(42.dp)
                                        .clip(RoundedCornerShape(11.dp))
                                        .background(palette.accentPrimary.copy(alpha = 0.14f))
                                        .border(0.5.dp, palette.accentPrimary.copy(alpha = 0.3f), RoundedCornerShape(11.dp))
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
                                        .padding(horizontal = 14.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text("Trim", color = palette.accentPrimary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                }
                            }

                            val addBg by animateColorAsState(
                                targetValue = if (hasSel) palette.accentPrimary else controlBg,
                                animationSpec = tween(180),
                                label = "addBtnBg"
                            )
                            val addFg by animateColorAsState(
                                targetValue = if (hasSel) palette.accentOnPrimary else palette.textMuted.copy(alpha = 0.55f),
                                animationSpec = tween(180),
                                label = "addBtnFg"
                            )
                            Box(
                                modifier = Modifier
                                    .height(42.dp)
                                    .clip(RoundedCornerShape(11.dp))
                                    .background(addBg)
                                    .then(if (!hasSel) Modifier.border(0.5.dp, hairline, RoundedCornerShape(11.dp)) else Modifier)
                                    .clickable(enabled = hasSel) {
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
                                    .padding(horizontal = 18.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    if (isImporting) "Adding…" else if (selected.isEmpty()) "Add" else "Add (${selected.size})",
                                    color = addFg,
                                    fontSize = 13.5.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    store.sourceRangeAsset?.let { rangeAsset ->
        SourceRangeModalSheet(
            store = store,
            asset = rangeAsset,
            onDismiss = { store.sourceRangeAsset = null }
        )
    }

    store.pendingLongVideoImport?.let { pending ->
        LongVideoImportModalSheet(store = store, pending = pending)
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
    val tileScale by animateFloatAsState(
        targetValue = if (isSelected) 0.96f else 1f,
        animationSpec = spring(dampingRatio = 0.72f, stiffness = 500f),
        label = "galleryTileScale"
    )
    Box(
        modifier = Modifier
            .aspectRatio(1f)
            .graphicsLayer {
                scaleX = tileScale
                scaleY = tileScale
            }
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xFF1A222C))
            .then(
                if (isSelected) Modifier.border(2.dp, palette.accentPrimary, RoundedCornerShape(10.dp))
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

/** Option A — Smart Long-Video Import Warning + Trim-on-Import Sheet (1:1 parity with iOS `LongVideoImportSheetView`). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LongVideoImportModalSheet(
    store: PrototypeStore,
    pending: PrototypeStore.PendingLongVideoImport
) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val accent = if (pending.isBlockedExtreme) palette.danger else palette.warning
    val controlBg = if (isDark) Color.White.copy(alpha = 0.06f) else Color(0xFFF1F5F9)
    val hairline = if (isDark) Color.White.copy(alpha = 0.09f) else palette.borderDefault
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = { store.dismissPendingLongImport() },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 18.dp)
                .padding(top = 6.dp, bottom = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(54.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(accent.copy(alpha = 0.14f))
                    .border(1.dp, accent.copy(alpha = 0.28f), RoundedCornerShape(16.dp)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = if (pending.isBlockedExtreme) Icons.Outlined.WarningAmber else Icons.Outlined.Schedule,
                    contentDescription = null,
                    tint = accent,
                    modifier = Modifier.size(24.dp)
                )
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    if (pending.isBlockedExtreme) "Video exceeds 60 min" else "Long video detected",
                    color = palette.textPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.3).sp
                )
                Text(
                    pending.reason,
                    color = palette.textMuted,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = 6.dp)
                )
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (isDark) Color.White.copy(alpha = 0.04f) else Color(0xFFF8FAFC))
                    .border(0.6.dp, hairline, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(painterResource(ClypraIcons.Video), contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(16.dp))
                Text(
                    pending.asset.name,
                    color = palette.textPrimary,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    store.formatTimecode(pending.asset.durationSec),
                    color = accent,
                    fontSize = 11.5.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold
                )
            }

            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(palette.accentPrimary)
                        .clickable { store.trimPendingLongImport() },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Icon(Icons.Outlined.ContentCut, contentDescription = null, tint = palette.accentOnPrimary, modifier = Modifier.size(15.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Trim on Import", color = palette.accentOnPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                }

                if (!pending.isBlockedExtreme) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(44.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(controlBg)
                            .border(0.6.dp, hairline, RoundedCornerShape(12.dp))
                            .clickable { store.importPendingLongImportWithProxy() },
                        contentAlignment = Alignment.Center
                    ) {
                        Text("Import Full + Enable Proxy", color = palette.textPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .clickable { store.dismissPendingLongImport() },
                    contentAlignment = Alignment.Center
                ) {
                    Text("Cancel", color = palette.textMuted, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}
