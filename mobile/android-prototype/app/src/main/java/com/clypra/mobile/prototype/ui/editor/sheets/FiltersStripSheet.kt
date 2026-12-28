package com.clypra.mobile.prototype.ui.editor.sheets

import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import java.io.File
import java.util.UUID
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import java.nio.ByteBuffer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Flagship Option A · Compact Live Strip Filters Sheet (CapCut / Instagram Edits DNA).
 * Keeps the live Vulkan/GPU preview unobstructed above with:
 * - Real current-frame thumbnail cards skinned via GPU ColorMatrix from API `gradingParams`
 * - Inline 0–100% intensity slider blending smoothly with haptic ticks at 0/50/100%
 * - Category chips (`All`, `★ Saved`, plus live API categories)
 * - Transactional `Reset` / `Apply ✓` footer (dismissing without Apply reverts cleanly)
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FiltersStripModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    val targetClip = store.selectedClip ?: store.activeProject?.clips?.firstOrNull {
        it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE
    }
    val activeFilterClip = store.selectedClip?.takeIf { it.kind == ClipKind.FILTER }
        ?: store.activeProject?.let { com.clypra.mobile.prototype.ui.editor.TimelineRules.activeFilterClip(it.tracks, it.clips, store.playheadSec) }

    var initialFilter by remember { mutableStateOf(activeFilterClip?.filterPreset ?: targetClip?.filterPreset ?: "None") }
    var initialIntensity by remember { mutableFloatStateOf(activeFilterClip?.filterIntensity ?: targetClip?.filterIntensity ?: 1f) }
    var didApply by remember { mutableStateOf(false) }
    var selectedCategory by remember { mutableStateOf("All") }
    var frameBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var lastSnapBucket by remember { mutableIntStateOf(-1) }
    val ctx = LocalContext.current
    val builtinLuts = remember {
        listOf(
            "builtin:teal-orange" to "Teal & Orange",
            "builtin:warm-film" to "Warm Film",
            "builtin:moody-fade" to "Moody Fade",
            "builtin:noir" to "Noir B&W"
        )
    }
    val cubePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        runCatching {
            val lutDir = File(ctx.filesDir, "luts").apply { mkdirs() }
            val dest = File(lutDir, "${UUID.randomUUID().toString().take(8)}.cube")
            val bytes = ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error("empty")
            if (bytes.isEmpty() || bytes.size > 8 * 1024 * 1024) error("size")
            dest.writeBytes(bytes)
            store.applyFilterClip(preset = dest.absolutePath, intensity = 1f, recordHistory = false)
            store.showToast("Applied custom .cube LUT")
        }.onFailure {
            store.showToast("Could not import .cube file")
        }
    }

    val result = remember(store.scenario.isOnline, store.catalogRevision) { store.fetchCatalog(CatalogKind.FILTER) }
    val orderedItems = remember(result.items) {
        val noneItem = result.items.firstOrNull { it.title == "None" || it.id == "flt-none" }
            ?: CatalogItem("flt-none", CatalogKind.FILTER, "Core", "Original", "rev-1", "sha256:fl00", 0xFF27313B, isBuiltIn = true)
        listOf(noneItem) + result.items.filterNot { it.title == "None" || it.id == "flt-none" }
    }
    val chips = remember(orderedItems) {
        listOf("All", "★ Saved") + orderedItems.drop(1).map { it.category }.distinct().sorted()
    }
    val visibleItems = orderedItems.filter { item ->
        val isNone = item.title == "None" || item.id == "flt-none"
        when (selectedCategory) {
            "All" -> true
            "★ Saved" -> isNone || item.id in store.favoriteFilterIds
            else -> isNone || item.category == selectedCategory
        }
    }

    val currentFilterName = activeFilterClip?.filterPreset ?: targetClip?.filterPreset ?: "None"
    val currentIntensity = (activeFilterClip?.filterIntensity ?: targetClip?.filterIntensity ?: 1f).coerceIn(0f, 1f)
    val isNeutral = currentFilterName == "None" || currentFilterName.isEmpty()
    val intensityPct = (currentIntensity * 100f).roundToInt()

    LaunchedEffect(targetClip?.id) {
        store.refreshCatalog(CatalogKind.FILTER)
        val clip = targetClip ?: return@LaunchedEffect
        val path = clip.mediaAssetId?.takeIf { it.startsWith("/") } ?: return@LaunchedEffect
        val localTime = (store.playheadSec - clip.startTimeSec + clip.trimStartSec).coerceAtLeast(0.0)
        val bmp = withContext(Dispatchers.IO) {
            if (clip.kind == ClipKind.IMAGE) {
                return@withContext StudioThumbnailLoader.loadDownsampledLocalImage(path, 256)
            }
            val res = ClypraEngine().extractThumbnailRgba(path, localTime, 128) ?: return@withContext null
            val (w, h, rgba) = res
            runCatching {
                Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply {
                    copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
                }
            }.getOrNull()
        }
        frameBitmap = bmp
    }

    DisposableEffect(Unit) {
        onDispose {
            store.isComparingOriginal = false
            if (!didApply) {
                store.applyFilterClip(
                    preset = initialFilter,
                    intensity = initialIntensity,
                    recordHistory = false
                )
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        scrimColor = Color.Black.copy(alpha = 0.08f),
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
                .padding(horizontal = 16.dp)
                .padding(bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            // Inline intensity slider
            if (targetClip == null) {
                Surface(
                    color = palette.accentPrimary.copy(alpha = 0.12f),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        "Import a video or image clip to preview & apply filters.",
                        color = palette.textPrimary,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(10.dp)
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().alpha(if (isNeutral) 0.38f else 1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    "Intensity",
                    color = palette.textMuted,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.width(54.dp)
                )
                Slider(
                    value = currentIntensity,
                    onValueChange = { f ->
                        val pct = (f * 100f).roundToInt()
                        val bucket = when {
                            pct == 0 -> 0
                            abs(pct - 50) <= 1 -> 50
                            pct == 100 -> 100
                            else -> -1
                        }
                        if (bucket != -1 && bucket != lastSnapBucket) {
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        }
                        lastSnapBucket = bucket
                        store.applyFilterClip(preset = currentFilterName, intensity = f, recordHistory = false)
                    },
                    enabled = !isNeutral,
                    valueRange = 0f..1f,
                    colors = SliderDefaults.colors(
                        thumbColor = palette.accentPrimary,
                        activeTrackColor = palette.accentPrimary,
                        inactiveTrackColor = palette.borderDefault,
                        activeTickColor = Color.Transparent,
                        inactiveTickColor = Color.Transparent
                    ),
                    modifier = Modifier.weight(1f).height(28.dp)
                )
                Text(
                    "$intensityPct%",
                    color = if (isNeutral) palette.textMuted else palette.accentPrimary,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.width(38.dp)
                )
            }

            // Real 3D .cube LUT chips + custom .cube importer (GPU trilinear WGSL)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                builtinLuts.forEach { (id, label) ->
                    val active = currentFilterName == id
                    Surface(
                        color = if (active) palette.accentPrimary else palette.accentPrimary.copy(alpha = 0.14f),
                        shape = RoundedCornerShape(999.dp),
                        modifier = Modifier
                            .height(26.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .clickable {
                                store.applyFilterClip(
                                    preset = id,
                                    intensity = if (active) currentIntensity else 1f,
                                    recordHistory = false
                                )
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            }
                    ) {
                        Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                            Text(
                                label,
                                color = if (active) palette.accentOnPrimary else palette.accentPrimary,
                                fontSize = 11.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold
                            )
                        }
                    }
                }
                Surface(
                    color = palette.surfaceRaised,
                    shape = RoundedCornerShape(999.dp),
                    modifier = Modifier
                        .height(26.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .clickable { cubePicker.launch(arrayOf("*/*")) }
                ) {
                    Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                        Text("+ .cube LUT", color = palette.textPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            // Category chips
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                chips.forEach { chip ->
                    val active = selectedCategory == chip
                    Surface(
                        color = if (active) palette.textPrimary else palette.surfaceRaised,
                        shape = RoundedCornerShape(999.dp),
                        modifier = Modifier
                            .height(28.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .clickable {
                                selectedCategory = chip
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            }
                    ) {
                        Box(Modifier.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                            Text(
                                chip,
                                color = if (active) palette.bgCanvas else palette.textMuted,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                            )
                        }
                    }
                }
            }

            // Horizontal live-frame thumbnail rail
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(9.dp)
            ) {
                visibleItems.forEach { item ->
                    val isNone = item.title == "None" || item.id == "flt-none"
                    val active = if (isNone) isNeutral else (currentFilterName == item.title || currentFilterName == item.id)
                    val isFav = item.id in store.favoriteFilterIds
                    FilterStripTile(
                        item = item,
                        displayTitle = if (isNone) "Original" else item.title,
                        isNone = isNone,
                        active = active,
                        isFav = isFav,
                        frameBitmap = frameBitmap,
                        onSelect = {
                            store.applyFilterClip(
                                preset = if (isNone) "None" else item.title,
                                intensity = if (isNone) 1f else if (currentFilterName == "None") 0.85f else currentIntensity,
                                recordHistory = false
                            )
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        },
                        onToggleFav = {
                            store.toggleFavoriteFilter(item.id)
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        }
                    )
                }
            }

            // Dual-action sticky footer
            Box(Modifier.fillMaxWidth().height(0.75.dp).background(palette.textMuted.copy(alpha = 0.14f)))
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "Reset",
                    color = palette.textMuted,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable {
                            store.applyFilterClip(preset = "None", intensity = 1f, recordHistory = false)
                        }
                        .padding(horizontal = 10.dp, vertical = 8.dp)
                )

                Spacer(Modifier.weight(1f))

                val dotColor = when {
                    result.isFromOfflineCache -> palette.warning
                    result.isLiveApi -> palette.success
                    result.hasCachedRemote -> palette.accentPrimary
                    else -> palette.textMuted
                }
                val statusLabel = when {
                    result.isFromOfflineCache -> "Offline"
                    result.isLiveApi -> "Online"
                    result.hasCachedRemote -> "Saved"
                    store.isFetchingCatalog -> "Syncing…"
                    else -> "Built-in"
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                    Text(statusLabel, color = dotColor, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                    if (store.scenario.isOnline) {
                        Icon(
                            Icons.Rounded.Refresh,
                            contentDescription = "Refresh filters",
                            tint = palette.textMuted,
                            modifier = Modifier
                                .size(18.dp)
                                .clickable { scope.launch { store.refreshCatalog(CatalogKind.FILTER, force = true) } }
                                .padding(2.dp)
                        )
                    }
                }

                Spacer(Modifier.weight(1f))

                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.accentPrimary)
                        .clickable {
                            val finalFilter = currentFilterName
                            val finalIntensity = currentIntensity
                            didApply = true
                            store.applyFilterClip(
                                preset = initialFilter,
                                intensity = initialIntensity,
                                recordHistory = false
                            )
                            if (finalFilter != initialFilter || abs(finalIntensity - initialIntensity) > 0.005f) {
                                store.applyFilterClip(
                                    preset = finalFilter,
                                    intensity = finalIntensity,
                                    recordHistory = true
                                )
                            }
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            store.activeSheet = EditorSheet.NONE
                        }
                        .padding(horizontal = 15.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text("Apply", color = palette.accentOnPrimary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    Icon(Icons.Rounded.Check, contentDescription = null, tint = palette.accentOnPrimary, modifier = Modifier.size(14.dp))
                }
            }
        }
    }
}

@Composable
private fun FilterStripTile(
    item: CatalogItem,
    displayTitle: String,
    isNone: Boolean,
    active: Boolean,
    isFav: Boolean,
    frameBitmap: Bitmap?,
    onSelect: () -> Unit,
    onToggleFav: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val base = Color(item.colorSeedHex)
    val scale by animateFloatAsState(
        targetValue = if (active) 1.04f else 1f,
        animationSpec = spring(dampingRatio = 0.78f, stiffness = 420f),
        label = "tileScale"
    )
    val shape = RoundedCornerShape(12.dp)
    val colorFilter = remember(item.params, isNone) {
        if (isNone) null else buildFilterColorMatrix(item.params)
    }

    Column(
        modifier = Modifier.width(66.dp).clickable(onClick = onSelect),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        Box(
            modifier = Modifier
                .size(width = 64.dp, height = 70.dp)
                .scale(scale)
                .clip(shape)
                .border(
                    width = if (active) 2.2.dp else 0.75.dp,
                    color = if (active) palette.accentPrimary else Color.White.copy(alpha = 0.12f),
                    shape = shape
                )
        ) {
            if (frameBitmap != null) {
                Image(
                    bitmap = frameBitmap.asImageBitmap(),
                    contentDescription = displayTitle,
                    contentScale = ContentScale.Crop,
                    colorFilter = colorFilter,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Box(
                    Modifier.fillMaxSize().background(
                        Brush.linearGradient(
                            colors = listOf(lerp(base, Color.White, 0.16f), base, lerp(base, Color.Black, 0.45f))
                        )
                    )
                )
            }

            Row(
                modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth().padding(4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (item.isFromApi) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(palette.success))
                }
                Spacer(Modifier.weight(1f))
                if (!isNone) {
                    Box(
                        modifier = Modifier
                            .size(18.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.42f))
                            .clickable(onClick = onToggleFav),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            if (isFav) Icons.Rounded.Star else Icons.Outlined.StarOutline,
                            contentDescription = "Favorite",
                            tint = if (isFav) Color(0xFFFCD34D) else Color.White.copy(alpha = 0.85f),
                            modifier = Modifier.size(11.dp)
                        )
                    }
                }
            }
        }
        Text(
            displayTitle,
            color = if (active) palette.accentPrimary else palette.textMuted,
            fontSize = 10.5.sp,
            fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

private fun buildFilterColorMatrix(params: Map<String, Double>): ColorFilter {
    val cm = ColorMatrix()
    val isGray = (params["grayscale"] ?: 0.0) > 0.5
    val sat = if (isGray) 0f else (params["saturation"] ?: 1.0).toFloat()
    val con = (params["contrast"] ?: 1.0).toFloat()
    val temp = (params["temperature"] ?: 0.0).toFloat()
    val sepia = (params["sepia"] ?: 0.0).toFloat()

    cm.setToSaturation(sat)
    val cOff = (-0.5f * con + 0.5f) * 255f
    val warmR = 1f + (temp * 0.25f) + (sepia * 0.18f)
    val warmB = 1f - (temp * 0.25f) - (sepia * 0.24f)
    val scaleMat = ColorMatrix(
        floatArrayOf(
            con * warmR, 0f, 0f, 0f, cOff,
            0f, con, 0f, 0f, cOff,
            0f, 0f, con * warmB, 0f, cOff,
            0f, 0f, 0f, 1f, 0f
        )
    )
    cm.timesAssign(scaleMat)
    return ColorFilter.colorMatrix(cm)
}
