package com.clypra.mobile.prototype.ui.editor.sheets

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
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
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Lightweight process-local LRU cache for real Studio sticker PNG thumbnails. */
private object StickerThumbCache {
    private val cache = object : LruCache<String, Bitmap>(16 * 1024) { // 16 MB
        override fun sizeOf(key: String, value: Bitmap): Int = (value.byteCount / 1024).coerceAtLeast(1)
    }

    fun get(url: String): Bitmap? = cache.get(url)

    suspend fun load(url: String): Bitmap? {
        cache.get(url)?.let { return it }
        return withContext(Dispatchers.IO) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 6000
                    readTimeout = 6000
                    setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
                }
                if (conn.responseCode in 200..299) {
                    conn.inputStream.use { stream ->
                        BitmapFactory.decodeStream(stream)?.also { bmp -> cache.put(url, bmp) }
                    }
                } else null
            } catch (_: Throwable) {
                null
            } finally {
                conn?.disconnect()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogBrowserModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val kind = store.activeCatalogKind
    val supportsLiveAudition = kind == CatalogKind.FILTER || kind == CatalogKind.VIDEO_EFFECT || kind == CatalogKind.TRANSITION
    val scope = rememberCoroutineScope()

    var searchText by remember { mutableStateOf("") }
    var selectedCategory by remember(kind) { mutableStateOf("All") }
    var keepOpenForPreview by remember { mutableStateOf(true) }

    val result = remember(kind, store.scenario.isOnline, store.catalogRevision) { store.fetchCatalog(kind) }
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
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false)

    LaunchedEffect(kind, store.scenario.isOnline) {
        selectedCategory = "All"
        store.refreshCatalog(kind)
    }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() },
        modifier = Modifier.statusBarsPadding().fillMaxHeight(if (supportsLiveAudition) 0.62f else 0.94f)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .navigationBarsPadding()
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
                        result.isFromOfflineCache -> palette.warning to if (result.hasCachedRemote) "Offline · Cached API" else "Offline · Built-in"
                        result.isLiveApi -> palette.success to "Live API"
                        result.hasCachedRemote -> palette.accentPrimary to "Cached API"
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

                if (RemoteCatalogClient.supportsLiveApi(kind) && store.scenario.isOnline) {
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
    val tileBg = if (isDark) Color.White.copy(alpha = 0.06f) else Color.Black.copy(alpha = 0.04f)
    var bitmap by remember(item.thumbnailUrl) {
        mutableStateOf(item.thumbnailUrl?.let { StickerThumbCache.get(it) })
    }
    LaunchedEffect(item.thumbnailUrl) {
        val url = item.thumbnailUrl ?: return@LaunchedEffect
        if (bitmap == null) {
            bitmap = StickerThumbCache.load(url)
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
