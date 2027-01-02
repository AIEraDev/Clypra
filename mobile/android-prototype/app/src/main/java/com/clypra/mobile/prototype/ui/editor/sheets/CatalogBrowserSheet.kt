package com.clypra.mobile.prototype.ui.editor.sheets

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.ui.platform.LocalContext
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.WifiOff
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlin.math.abs
import kotlin.math.roundToInt
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.RemoteCatalogClient
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.util.Locale
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogBrowserModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val kind = store.activeCatalogKind
    val supportsLiveAudition = kind == CatalogKind.FILTER || kind == CatalogKind.VIDEO_EFFECT || kind == CatalogKind.BODY_EFFECT || kind == CatalogKind.TRANSITION
    val scope = rememberCoroutineScope()

    var searchText by remember { mutableStateOf("") }
    var selectedCategory by remember(kind) { mutableStateOf("All") }
    var keepOpenForPreview by remember { mutableStateOf(true) }

    val result = remember(kind, store.effectiveIsOnline, store.catalogRevision) { store.fetchCatalog(kind) }
    val categories = remember(result.items) { listOf("All") + result.items.map { it.category }.distinct().sorted() }
    val trimmed = searchText.trim().lowercase(Locale.US)
    val filtered = result.items.filter { item ->
        val catOk = selectedCategory == "All" || item.category == selectedCategory
        if (!catOk) false
        else if (trimmed.isEmpty()) true
        else item.title.lowercase(Locale.US).contains(trimmed) ||
            item.category.lowercase(Locale.US).contains(trimmed) ||
            (item.renderer?.lowercase(Locale.US)?.contains(trimmed) == true) ||
            item.tags.any { it.lowercase(Locale.US).contains(trimmed) }
    }
    val activeClip = store.selectedClip ?: store.activeProject?.clips?.firstOrNull {
        it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE
    }
    val isStickerGrid = kind == CatalogKind.STICKER
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(kind, store.effectiveIsOnline) {
        selectedCategory = "All"
        store.refreshCatalog(kind)
    }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        scrimColor = if (supportsLiveAudition) Color.Black.copy(alpha = 0.08f) else BottomSheetDefaults.ScrimColor,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(if (supportsLiveAudition) 0.56f else 0.92f)
                .navigationBarsPadding()
                .imePadding()
                .padding(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(11.dp)
        ) {
            // Header
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            kind.displayName,
                            color = palette.textPrimary,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.4).sp
                        )
                        Text(
                            "${filtered.size}",
                            color = palette.textMuted,
                            fontSize = 11.5.sp
                        )
                    }
                    val (dotColor, statusText) = when {
                        result.isFromOfflineCache -> palette.warning to if (result.hasCachedRemote) "Offline · Saved" else "Offline · Built-in"
                        result.isLiveApi -> palette.success to "Online"
                        result.hasCachedRemote -> palette.accentPrimary to "Saved"
                        RemoteCatalogClient.supportsLiveApi(kind) -> {
                            (if (store.isFetchingCatalog) palette.accentPrimary else palette.textMuted) to
                                if (store.isFetchingCatalog) "Syncing Studio…" else "Built-in"
                        }
                        else -> palette.textMuted to "Studio Presets"
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                        Text(statusText, color = dotColor, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }

                if (RemoteCatalogClient.supportsLiveApi(kind) && store.effectiveIsOnline) {
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(glassBg)
                            .clickable(enabled = !store.isFetchingCatalog) {
                                scope.launch { store.refreshCatalog(kind, force = true) }
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        if (store.isFetchingCatalog) {
                            CircularProgressIndicator(
                                color = palette.accentPrimary,
                                strokeWidth = 2.dp,
                                modifier = Modifier.size(16.dp)
                            )
                        } else {
                            Icon(Icons.Rounded.Refresh, contentDescription = "Refresh", tint = palette.textPrimary, modifier = Modifier.size(17.dp))
                        }
                    }
                    Spacer(Modifier.width(8.dp))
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

            // Search bar, kind switcher pills, and category chips (hidden on focused Transitions sheet)
            if (kind != CatalogKind.TRANSITION) {
            // Inline search bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(38.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(palette.surfaceRaised)
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(painterResource(ClypraIcons.Search), contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(15.dp))
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (searchText.isEmpty()) {
                        Text(
                            "Search ${kind.displayName.lowercase(Locale.US)}, tags…",
                            color = palette.textMuted,
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    BasicTextField(
                        value = searchText,
                        onValueChange = { searchText = it },
                        singleLine = true,
                        textStyle = TextStyle(color = palette.textPrimary, fontSize = 13.sp),
                        cursorBrush = SolidColor(palette.accentPrimary),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (searchText.isNotEmpty()) {
                    Icon(
                        Icons.Rounded.Close,
                        contentDescription = "Clear",
                        tint = palette.textMuted,
                        modifier = Modifier.size(15.dp).clickable { searchText = "" }
                    )
                }
            }

            // Scrollable catalog switcher pills
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(7.dp)
            ) {
                listOf(
                    CatalogKind.FILTER to "Filters",
                    CatalogKind.VIDEO_EFFECT to "Effects",
                    CatalogKind.TRANSITION to "Transitions",
                    CatalogKind.STICKER to "Stickers",
                    CatalogKind.TEXT_EFFECT to "Text FX",
                    CatalogKind.TEXT_TEMPLATE to "Templates",
                    CatalogKind.CAPTION_STYLE to "Captions",
                    CatalogKind.AUDIO to "Audio"
                ).forEach { (k, lbl) ->
                    val active = kind == k
                    Surface(
                        color = if (active) palette.textPrimary else palette.surfaceRaised,
                        shape = RoundedCornerShape(999.dp),
                        modifier = Modifier
                            .height(33.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .clickable {
                                searchText = ""
                                selectedCategory = "All"
                                store.activeCatalogKind = k
                            }
                    ) {
                        Box(Modifier.padding(horizontal = 13.dp), contentAlignment = Alignment.Center) {
                            Text(
                                lbl,
                                color = if (active) palette.bgCanvas else palette.textMuted,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                            )
                        }
                    }
                }
            }

            // Category chips + live audition toggle
            if (categories.size > 1 || supportsLiveAudition) {
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (supportsLiveAudition) {
                        Surface(
                            color = if (keepOpenForPreview) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .height(28.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable { keepOpenForPreview = !keepOpenForPreview }
                        ) {
                            Row(
                                Modifier.padding(horizontal = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Icon(
                                    if (keepOpenForPreview) Icons.Rounded.Visibility else Icons.Rounded.VisibilityOff,
                                    contentDescription = null,
                                    tint = if (keepOpenForPreview) palette.accentPrimary else palette.textMuted,
                                    modifier = Modifier.size(13.dp)
                                )
                                Text(
                                    if (keepOpenForPreview) "Live" else "Apply & close",
                                    color = if (keepOpenForPreview) palette.accentPrimary else palette.textMuted,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                    if (categories.size > 1) {
                        categories.forEach { cat ->
                            val active = selectedCategory == cat
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .height(28.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { selectedCategory = cat }
                            ) {
                                Box(Modifier.padding(horizontal = 11.dp), contentAlignment = Alignment.Center) {
                                    Text(
                                        cat,
                                        color = if (active) palette.accentPrimary else palette.textMuted,
                                        fontSize = 11.5.sp,
                                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                                    )
                                }
                            }
                        }
                    }
                }
            }
            }

            if (result.isFromOfflineCache && result.message != null) {
                Surface(color = palette.warning.copy(alpha = 0.14f), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.WifiOff, contentDescription = null, tint = palette.warning, modifier = Modifier.size(14.dp))
                        Spacer(Modifier.width(7.dp))
                        Text(result.message, color = palette.textPrimary, fontSize = 11.5.sp)
                    }
                }
            }

            if (store.isFetchingCatalog && !result.hasCachedRemote && filtered.isEmpty()) {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(if (isStickerGrid) 3 else 2),
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(6) {
                        Box(
                            Modifier
                                .height(if (isStickerGrid) 104.dp else 102.dp)
                                .clip(RoundedCornerShape(13.dp))
                                .background(palette.surfaceRaised.copy(alpha = 0.65f))
                        )
                    }
                }
            } else if (filtered.isEmpty()) {
                Column(
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Icon(painterResource(ClypraIcons.Search), contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(22.dp))
                    Spacer(Modifier.height(8.dp))
                    Text("No matches for \"$searchText\"", color = palette.textPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Clear filters",
                        color = palette.accentPrimary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable {
                            searchText = ""
                            selectedCategory = "All"
                        }
                    )
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(if (isStickerGrid) 3 else 2),
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(filtered, key = { it.id }) { item ->
                        val applied = when (item.kind) {
                            CatalogKind.FILTER -> activeClip?.filterPreset == item.title || activeClip?.filterPreset == item.id
                            CatalogKind.VIDEO_EFFECT -> activeClip?.effectKind == item.title || activeClip?.effectKind == item.id
                            CatalogKind.BODY_EFFECT -> activeClip?.bodyEffectKind == item.title || activeClip?.bodyEffectKind == item.id
                            CatalogKind.TRANSITION -> activeClip?.transitionAfter == item.title || activeClip?.transitionAfter == item.id
                            else -> false
                        }
                        if (isStickerGrid) {
                            StickerGridTile(item = item, isDark = isDark) {
                                store.applyCatalogItem(item)
                                store.activeSheet = EditorSheet.NONE
                            }
                        } else {
                            CatalogPresetCard(
                                item = item,
                                cached = store.catalogRepo.isCached(item.id),
                                applied = applied
                            ) {
                                store.applyCatalogItem(item)
                                if (!supportsLiveAudition || !keepOpenForPreview) {
                                    store.activeSheet = EditorSheet.NONE
                                }
                            }
                        }
                    }
                }
            }

            val appliedTransition = activeClip?.transitionAfter
            if (kind == CatalogKind.TRANSITION && !appliedTransition.isNullOrBlank()) {
                val savedDuration = (activeClip.transitionDurationSec ?: 0.6).coerceIn(0.2, 2.0).toFloat()
                var draftDuration by remember(activeClip.id, savedDuration) { mutableFloatStateOf(savedDuration) }
                val presets = listOf(0.3f, 0.6f, 1.0f, 1.5f)
                Surface(
                    color = palette.surfaceRaised.copy(alpha = 0.92f),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp)
                ) {
                    Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                "Duration · $appliedTransition",
                                color = palette.textPrimary,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1
                            )
                            Text(
                                "${(draftDuration * 10f).roundToInt() / 10.0}s",
                                color = palette.accentPrimary,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        Slider(
                            value = draftDuration,
                            onValueChange = { draftDuration = it },
                            onValueChangeFinished = {
                                val snapped = ((draftDuration * 20f).roundToInt() / 20.0).coerceIn(0.2, 2.0)
                                draftDuration = snapped.toFloat()
                                store.updateTransitionDuration(snapped)
                            },
                            valueRange = 0.2f..2.0f,
                            colors = SliderDefaults.colors(
                                thumbColor = palette.accentPrimary,
                                activeTrackColor = palette.accentPrimary,
                                inactiveTrackColor = palette.surfaceCard
                            ),
                            modifier = Modifier.fillMaxWidth()
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            presets.forEach { preset ->
                                val selected = abs(draftDuration - preset) < 0.04f
                                Surface(
                                    color = if (selected) palette.accentPrimary else palette.surfaceCard,
                                    shape = RoundedCornerShape(999.dp),
                                    modifier = Modifier
                                        .weight(1f)
                                        .clickable {
                                            draftDuration = preset
                                            store.updateTransitionDuration(preset.toDouble())
                                        }
                                ) {
                                    Box(
                                        modifier = Modifier.padding(vertical = 6.dp),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Text(
                                            "${preset}s",
                                            color = if (selected) Color.Black else palette.textPrimary,
                                            fontSize = 11.5.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StickerGridTile(
    item: CatalogItem,
    isDark: Boolean,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val context = LocalContext.current
    val tileBg = if (isDark) Color.White.copy(alpha = 0.06f) else Color.Black.copy(alpha = 0.04f)
    var bitmap by remember(item.thumbnailUrl) {
        mutableStateOf(item.thumbnailUrl?.let { StudioThumbnailLoader.getCached(it) })
    }
    LaunchedEffect(item.thumbnailUrl) {
        val url = item.thumbnailUrl ?: return@LaunchedEffect
        if (bitmap == null) {
            bitmap = StudioThumbnailLoader.load(url, context)
        }
    }

    Column(
        modifier = Modifier.clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(1f)
                .clip(RoundedCornerShape(12.dp))
                .background(tileBg),
            contentAlignment = Alignment.Center
        ) {
            val loaded = bitmap
            if (loaded != null) {
                Image(
                    bitmap = loaded.asImageBitmap(),
                    contentDescription = item.title,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize().padding(10.dp)
                )
            } else {
                val base = Color(item.colorSeedHex)
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(base.copy(alpha = 0.30f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painterResource(ClypraIcons.StickersTab),
                        contentDescription = null,
                        tint = lerp(base, Color.White, 0.45f),
                        modifier = Modifier.size(20.dp)
                    )
                }
            }

            Row(
                modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth().padding(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (item.animated) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(palette.accentPrimary.copy(alpha = 0.88f))
                            .padding(horizontal = 5.dp, vertical = 2.dp)
                    ) {
                        Text("LOTTIE", color = Color.White, fontSize = 8.sp, fontWeight = FontWeight.Bold)
                    }
                }
                Spacer(Modifier.weight(1f))
                if (item.isFromApi) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(palette.success))
                }
            }
        }
        Text(
            item.title,
            color = palette.textPrimary,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun CatalogPresetCard(
    item: CatalogItem,
    cached: Boolean,
    applied: Boolean,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val base = Color(item.colorSeedHex)
    val sourceLabel = when {
        item.isFromApi -> "API"
        item.isBuiltIn -> "Built-in"
        cached -> "Cached"
        else -> "Cloud"
    }
    val shape = RoundedCornerShape(13.dp)

    Box(
        modifier = Modifier
            .height(102.dp)
            .clip(shape)
            .background(
                Brush.linearGradient(
                    colors = listOf(lerp(base, Color.White, 0.16f), base, lerp(base, Color.Black, 0.46f))
                )
            )
            .border(
                width = if (applied) 2.2.dp else 0.75.dp,
                color = if (applied) palette.accentPrimary else Color.White.copy(alpha = 0.08f),
                shape = shape
            )
            .clickable(onClick = onClick)
            .padding(11.dp)
    ) {
        Row(
            modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(5.dp))
                    .background(if (item.isFromApi) palette.success.copy(alpha = 0.72f) else Color.Black.copy(alpha = 0.45f))
                    .padding(horizontal = 6.dp, vertical = 2.dp)
            ) {
                Text(sourceLabel, color = Color.White.copy(alpha = 0.95f), fontSize = 9.5.sp, fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.weight(1f))
            if (applied) {
                Icon(
                    Icons.Rounded.CheckCircle,
                    contentDescription = "Applied",
                    tint = palette.accentPrimary,
                    modifier = Modifier.size(16.dp)
                )
            } else {
                item.paramBadge?.let { badge ->
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(5.dp))
                            .background(Color.Black.copy(alpha = 0.42f))
                            .padding(horizontal = 5.dp, vertical = 2.dp)
                    ) {
                        Text(badge, color = Color.White.copy(alpha = 0.92f), fontSize = 9.sp, maxLines = 1)
                    }
                }
            }
        }

        Column(modifier = Modifier.align(Alignment.BottomStart), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                item.title,
                color = Color.White,
                fontWeight = FontWeight.Bold,
                fontSize = 13.5.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                if (!item.easing.isNullOrEmpty()) "${item.category} · ${item.easing}" else item.category,
                color = Color.White.copy(alpha = 0.78f),
                fontSize = 10.5.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}
