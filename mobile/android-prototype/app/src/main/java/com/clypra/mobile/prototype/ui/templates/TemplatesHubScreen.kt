package com.clypra.mobile.prototype.ui.templates

import android.os.Build
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.BugReport
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.R
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.HomeTab
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.ClypraSpacing
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch



import com.clypra.mobile.prototype.logic.ProjectFilter
import com.clypra.mobile.prototype.logic.computeProjectStats
import com.clypra.mobile.prototype.logic.filterAndSortProjects
import com.clypra.mobile.prototype.logic.formatProjectSummaryLine
import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.ThemeTransitionStyle
import com.clypra.mobile.prototype.ui.AnimatedThemeToggleButton
import com.clypra.mobile.prototype.ui.editor.sheets.SendToDesktopModalSheet
import com.clypra.mobile.prototype.ui.SpotlightSearchOverlay
import com.clypra.mobile.prototype.ui.components.tabIconRes
import com.clypra.mobile.prototype.ui.components.tabLabel
import com.clypra.mobile.prototype.ui.capture.CaptureScreen
import com.clypra.mobile.prototype.ui.components.ActionSheetRow
import com.clypra.mobile.prototype.ui.components.ClypraBottomNavBar
import com.clypra.mobile.prototype.ui.components.GroupedToggleRow
import com.clypra.mobile.prototype.ui.components.HeaderCircleButton
import com.clypra.mobile.prototype.ui.components.SettingsIconTile
import com.clypra.mobile.prototype.ui.components.SettingsIndentedDivider
import com.clypra.mobile.prototype.ui.components.SettingsSectionLabel
import com.clypra.mobile.prototype.ui.components.SettingToggleRow
import com.clypra.mobile.prototype.ui.components.StorageLegendDot
import com.clypra.mobile.prototype.ui.components.ThemePreviewTile
import com.clypra.mobile.prototype.ui.home.EditStudioHomeScreen
import com.clypra.mobile.prototype.ui.projects.ProjectsListScreen
import com.clypra.mobile.prototype.ui.settings.SettingsScreen
import com.clypra.mobile.prototype.ui.sheets.DebugScenarioModalSheet
import com.clypra.mobile.prototype.ui.sheets.NewProjectModalSheet
import com.clypra.mobile.prototype.ui.sheets.ProjectActionsSheet

/**
 * Flagship Templates Discovery Hub covering all 8 creative catalogs
 * with featured hero banner, kind-specific artwork previews, and Spotlight search trigger.
 */
@Composable
internal fun TemplatesHubScreen(store: PrototypeStore, columns: Int) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    var selectedKind by remember { mutableStateOf(CatalogKind.TEXT_TEMPLATE) }
    var showSavedOnly by remember { mutableStateOf(false) }
    var previewItem by remember { mutableStateOf<CatalogItem?>(null) }
    var searchBtnCenter by remember { mutableStateOf(Offset.Unspecified) }

    val kinds = listOf(
        CatalogKind.TEXT_TEMPLATE to "Templates",
        CatalogKind.TEXT_EFFECT to "Text FX",
        CatalogKind.CAPTION_STYLE to "Captions",
        CatalogKind.TEXT_ANIMATION to "Text Anim",
        CatalogKind.MEDIA_ANIMATION to "Clip Anim",
        CatalogKind.STICKER to "Stickers",
        CatalogKind.FILTER to "Filters",
        CatalogKind.VIDEO_EFFECT to "Effects",
        CatalogKind.BODY_EFFECT to "Body FX",
        CatalogKind.TRANSITION to "Transitions",
        CatalogKind.AUDIO to "Audio"
    )
    val fetchResult = remember(selectedKind, store.effectiveIsOnline, store.catalogRevision) {
        store.catalogRepo.fetch(selectedKind, store.effectiveIsOnline, includeBuiltIn = false)
    }
    val displayedItems = remember(showSavedOnly, fetchResult.items, store.bookmarkedCatalogKeys, store.favoriteFilterIds, store.catalogRevision) {
        if (showSavedOnly) {
            store.catalogRepo.allCachedApiItems().filter { store.isBookmarked(it) }
        } else {
            fetchResult.items
        }
    }
    val isFetchingThisKind = !showSavedOnly && store.catalogFetchingKind == selectedKind
    val didFailThisKind = !showSavedOnly && selectedKind in store.catalogFailedKinds
    val scope = rememberCoroutineScope()
    LaunchedEffect(selectedKind, store.effectiveIsOnline) {
        store.refreshCatalog(selectedKind)
    }

    val useItem: (CatalogItem) -> Unit = { item ->
        val existing = store.projects.firstOrNull()
        if (existing != null) {
            store.openProject(existing.id)
        } else {
            store.createProject(item.title, store.defaultAspect, openPickerAfter = false)
        }
        store.applyCatalogItem(item)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
            .statusBarsPadding()
            .padding(horizontal = 16.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                "Library",
                color = palette.textPrimary,
                fontSize = 22.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.5).sp
            )
            Spacer(Modifier.width(8.dp))
            if (isFetchingThisKind) {
                androidx.compose.material3.CircularProgressIndicator(
                    modifier = Modifier.size(13.dp),
                    strokeWidth = 1.6.dp,
                    color = palette.accentPrimary
                )
            } else {
                Text(
                    "${displayedItems.size}",
                    color = palette.textMuted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                )
            }
            Spacer(Modifier.weight(1f))
            if (fetchResult.isFromOfflineCache) {
                Box(
                    modifier = Modifier
                        .background(palette.warning.copy(alpha = 0.14f), RoundedCornerShape(6.dp))
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Text(
                        "Offline",
                        color = palette.warning,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                Spacer(Modifier.width(8.dp))
            }
            val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.05f)
            Box(
                modifier = Modifier.onGloballyPositioned { coords ->
                    val pos = coords.positionInRoot()
                    searchBtnCenter = Offset(pos.x + coords.size.width / 2f, pos.y + coords.size.height / 2f)
                }
            ) {
                HeaderCircleButton(
                    iconRes = ClypraIcons.Search,
                    contentDescription = "Search catalog",
                    bg = glassBg,
                    tint = palette.textPrimary,
                    onClick = { store.openSpotlight(searchBtnCenter) }
                )
            }
        }

        Spacer(Modifier.height(4.dp))

        // Scrollable catalog pill strip with Saved bookmarks toggle
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(7.dp)
        ) {
            Surface(
                color = if (showSavedOnly) palette.accentPrimary else palette.surfaceRaised,
                shape = RoundedCornerShape(ClypraRadius.pill),
                modifier = Modifier
                    .height(34.dp)
                    .clip(RoundedCornerShape(ClypraRadius.pill))
                    .clickable { showSavedOnly = !showSavedOnly }
            ) {
                Row(
                    Modifier.padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        if (showSavedOnly) "★ Saved" else "☆ Saved",
                        color = if (showSavedOnly) palette.accentOnPrimary else palette.textMuted,
                        fontSize = 12.5.sp,
                        fontWeight = if (showSavedOnly) FontWeight.SemiBold else FontWeight.Medium,
                        maxLines = 1
                    )
                }
            }
            kinds.forEach { (kind, label) ->
                val active = !showSavedOnly && selectedKind == kind
                Surface(
                    color = if (active) palette.textPrimary else palette.surfaceRaised,
                    shape = RoundedCornerShape(ClypraRadius.pill),
                    modifier = Modifier
                        .height(34.dp)
                        .clip(RoundedCornerShape(ClypraRadius.pill))
                        .clickable {
                            showSavedOnly = false
                            selectedKind = kind
                        }
                ) {
                    Box(Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        Text(
                            label,
                            color = if (active) palette.bgCanvas else palette.textMuted,
                            fontSize = 12.5.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 1
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(14.dp))

        val featured = if (showSavedOnly) null else displayedItems.firstOrNull()
        if (displayedItems.isEmpty()) {
            if (showSavedOnly) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 72.dp, bottom = 104.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text("No saved bookmarks yet", color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    Text("Tap the bookmark star on any Library item to save it here.", color = palette.textMuted, fontSize = 12.sp, textAlign = TextAlign.Center)
                }
            } else {
                LibraryEmptyState(
                    kind = selectedKind,
                    isLoading = isFetchingThisKind,
                    isOffline = !store.effectiveIsOnline,
                    didFail = didFailThisKind,
                    onRetry = {
                        scope.launch { store.refreshCatalog(selectedKind, force = true) }
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 56.dp, bottom = 104.dp)
                )
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(columns),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                contentPadding = PaddingValues(bottom = 104.dp)
            ) {
                if (featured != null) {
                    item(key = "featured-hero", span = { GridItemSpan(maxLineSpan) }) {
                        val base = Color(featured.colorSeedHex)
                        val ctx = androidx.compose.ui.platform.LocalContext.current
                        var heroBmp by remember(featured.thumbnailUrl) {
                            mutableStateOf<android.graphics.Bitmap?>(featured.thumbnailUrl?.let { com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader.getCached(it) })
                        }
                        LaunchedEffect(featured.thumbnailUrl) {
                            val url = featured.thumbnailUrl
                            if (!url.isNullOrBlank()) {
                                heroBmp = com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader.load(url, ctx)
                            } else {
                                heroBmp = null
                            }
                        }
                        // Compact featured hero banner — side-by-side layout prevents artwork/text overlap
                        val hasThumb = !featured.thumbnailUrl.isNullOrBlank()
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(110.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(
                                    Brush.linearGradient(
                                        colors = listOf(lerp(base, palette.accentPrimary, 0.25f), lerp(base, Color.Black, 0.56f))
                                    )
                                )
                                .clickable { previewItem = featured }
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .fillMaxHeight()
                            ) {
                                Box(
                                    modifier = Modifier
                                        .background(Color.Black.copy(alpha = 0.32f), RoundedCornerShape(4.dp))
                                        .padding(horizontal = 6.dp, vertical = 2.dp)
                                ) {
                                    Text(
                                        "FEATURED · ${featured.kind.displayName.uppercase()}",
                                        color = Color.White.copy(alpha = 0.95f),
                                        fontSize = 8.sp,
                                        lineHeight = 10.sp,
                                        fontWeight = FontWeight.Bold,
                                        letterSpacing = 0.45.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                Spacer(Modifier.weight(1f))
                                Text(
                                    featured.title,
                                    color = Color.White,
                                    fontSize = 15.sp,
                                    lineHeight = 18.sp,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = (-0.3).sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    if (fetchResult.isFromOfflineCache) "${featured.category} · Saved" else "${featured.category} · Online",
                                    color = Color.White.copy(alpha = 0.78f),
                                    fontSize = 10.5.sp,
                                    lineHeight = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.padding(top = 1.dp)
                                )
                                Spacer(Modifier.weight(1f))
                                Surface(
                                    color = Color.White,
                                    shape = RoundedCornerShape(6.dp),
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable { useItem(featured) }
                                ) {
                                    Text(
                                        "Use",
                                        color = Color(0xFF0B0E12),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.5.dp)
                                    )
                                }
                            }
                            if (hasThumb) {
                                Box(
                                    modifier = Modifier
                                        .width(118.dp)
                                        .height(88.dp)
                                        .clip(RoundedCornerShape(9.dp))
                                        .background(Color.Black.copy(alpha = 0.36f)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    heroBmp?.let { bmp ->
                                        Image(
                                            bitmap = bmp.asImageBitmap(),
                                            contentDescription = featured.title,
                                            contentScale = ContentScale.Fit,
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .padding(6.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                items(displayedItems, key = { "${it.kind.name}:${it.id}" }) { item ->
                    TemplatePreviewCard(
                        item = item,
                        cached = store.catalogRepo.isCached(item.id),
                        isOffline = fetchResult.isFromOfflineCache,
                        isBookmarked = store.isBookmarked(item),
                        onToggleBookmark = { store.toggleBookmark(item) },
                        onClick = { previewItem = item },
                        onUse = { useItem(item) }
                    )
                }
            }
        }
    }

    previewItem?.let { item ->
        LibraryItemPreviewModalSheet(
            item = item,
            cached = store.catalogRepo.isCached(item.id),
            isOffline = fetchResult.isFromOfflineCache,
            isBookmarked = store.isBookmarked(item),
            onToggleBookmark = { store.toggleBookmark(item) },
            onDismiss = { previewItem = null },
            onUse = {
                previewItem = null
                useItem(item)
            }
        )
    }
}

private fun formatDurationBadge(dur: Double): String {
    val rounded = kotlin.math.round(dur)
    if (kotlin.math.abs(dur - rounded) < 0.005) return "${rounded.toInt()}s"
    return String.format(java.util.Locale.US, "%.2f", dur).trimEnd('0').trimEnd('.') + "s"
}

private fun emptyStateNoun(kind: CatalogKind): String = when (kind) {
    CatalogKind.AUDIO -> "audio tracks"
    CatalogKind.FILTER -> "filters"
    else -> kind.displayName.lowercase(java.util.Locale.US)
}

@Composable
private fun LibraryEmptyState(
    kind: CatalogKind,
    isLoading: Boolean,
    isOffline: Boolean,
    didFail: Boolean,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalClypraPalette.current
    val kindLower = emptyStateNoun(kind)
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (isLoading) {
            Box(
                modifier = Modifier.size(48.dp),
                contentAlignment = Alignment.Center
            ) {
                androidx.compose.material3.CircularProgressIndicator(
                    modifier = Modifier.size(28.dp),
                    strokeWidth = 2.4.dp,
                    color = palette.accentPrimary
                )
            }
            Text(
                "Loading $kindLower…",
                color = palette.textPrimary,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                "Fetching the latest items from Clypra.",
                color = palette.textMuted,
                fontSize = 12.sp,
                textAlign = TextAlign.Center
            )
        } else {
            val iconRes = when (kind) {
                CatalogKind.AUDIO -> ClypraIcons.AudioTab
                CatalogKind.STICKER -> ClypraIcons.StickersTab
                CatalogKind.TRANSITION -> ClypraIcons.TransitionsTab
                CatalogKind.FILTER -> ClypraIcons.FiltersTab
                CatalogKind.VIDEO_EFFECT, CatalogKind.BODY_EFFECT -> ClypraIcons.EffectsTab
                CatalogKind.CAPTION_STYLE -> ClypraIcons.CaptionsTab
                else -> ClypraIcons.LaunchTemplates
            }
            Box(
                modifier = Modifier
                    .size(56.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(palette.surfaceRaised),
                contentAlignment = Alignment.Center
            ) {
                if (isOffline || didFail) {
                    Icon(
                        imageVector = Icons.Outlined.WarningAmber,
                        contentDescription = null,
                        tint = palette.warning,
                        modifier = Modifier.size(24.dp)
                    )
                } else {
                    Icon(
                        painter = painterResource(iconRes),
                        contentDescription = null,
                        tint = palette.accentPrimary,
                        modifier = Modifier.size(24.dp)
                    )
                }
            }

            Text(
                text = when {
                    isOffline -> "You're offline"
                    didFail -> "Couldn't load $kindLower"
                    else -> "No $kindLower yet"
                },
                color = palette.textPrimary,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center
            )

            Text(
                text = when {
                    isOffline -> "Connect to the internet to load $kindLower."
                    didFail -> "Check your connection and try again."
                    else -> "New $kindLower uploaded to Clypra will appear here automatically."
                },
                color = palette.textMuted,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 28.dp)
            )

            Box(
                modifier = Modifier
                    .padding(top = 2.dp)
                    .height(36.dp)
                    .clip(CircleShape)
                    .background(palette.accentPrimary.copy(alpha = 0.14f))
                    .clickable(onClick = onRetry)
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = if (didFail || isOffline) "Retry" else "Refresh",
                    color = palette.accentPrimary,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LibraryItemPreviewModalSheet(
    item: CatalogItem,
    cached: Boolean,
    isOffline: Boolean,
    isBookmarked: Boolean,
    onToggleBookmark: () -> Unit,
    onDismiss: () -> Unit,
    onUse: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val base = Color(item.colorSeedHex)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val ctx = LocalContext.current
    var bmp by remember(item.thumbnailUrl) {
        mutableStateOf(item.thumbnailUrl?.let { StudioThumbnailLoader.getCached(it) })
    }
    var thumbFailed by remember(item.thumbnailUrl) { mutableStateOf(false) }
    LaunchedEffect(item.thumbnailUrl) {
        val url = item.thumbnailUrl
        if (url.isNullOrBlank()) {
            thumbFailed = true
            return@LaunchedEffect
        }
        if (bmp == null) {
            val loaded = StudioThumbnailLoader.load(url, ctx)
            if (loaded != null) bmp = loaded else thumbFailed = true
        }
    }
    val params = remember(item.params) { item.params.entries.sortedBy { it.key }.take(4) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = if (palette.isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { com.clypra.mobile.prototype.ui.editor.sheets.SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 18.dp)
                .padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(176.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        Brush.linearGradient(
                            colors = listOf(lerp(Color(0xFF0F151D), base, 0.18f), Color(0xFF0A0E14))
                        )
                    ),
                contentAlignment = Alignment.Center
            ) {
                val loaded = bmp
                when {
                    loaded != null -> Image(
                        bitmap = loaded.asImageBitmap(),
                        contentDescription = item.title,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize().padding(16.dp)
                    )
                    thumbFailed -> Text(
                        text = item.title,
                        color = Color.White,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(horizontal = 18.dp)
                    )
                    else -> androidx.compose.material3.CircularProgressIndicator(
                        modifier = Modifier.size(22.dp),
                        strokeWidth = 2.dp,
                        color = palette.accentPrimary
                    )
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = item.title,
                    color = palette.textPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    LibraryMetaPill(item.kind.displayName, palette.accentPrimary.copy(alpha = 0.14f), palette.accentPrimary)
                    LibraryMetaPill(item.category, palette.surfaceRaised, palette.textMuted)
                    LibraryMetaPill(
                        if (isOffline) "Saved" else "Online",
                        if (cached) palette.success.copy(alpha = 0.14f) else palette.surfaceRaised,
                        if (cached) palette.success else palette.textMuted
                    )
                    item.durationSec?.let { dur ->
                        LibraryMetaPill(formatDurationBadge(dur), palette.surfaceRaised, palette.textMuted)
                    }
                }
                if (params.isNotEmpty()) {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        params.forEach { (k, v) ->
                            val lbl = k.replace("_", " ").replaceFirstChar { it.uppercase() }
                            LibraryMetaPill("$lbl: ${String.format(java.util.Locale.US, "%.2f", v)}", palette.surfaceRaised, palette.textMuted)
                        }
                    }
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    modifier = Modifier
                        .size(46.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(if (isBookmarked) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised)
                        .clickable(onClick = onToggleBookmark),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        if (isBookmarked) "★" else "☆",
                        color = if (isBookmarked) palette.accentPrimary else palette.textPrimary,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(46.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(palette.surfaceRaised)
                        .clickable(onClick = onDismiss),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Close", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(46.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(palette.accentPrimary)
                        .clickable(onClick = onUse),
                    contentAlignment = Alignment.Center
                ) {
                    Text("Use in Project", color = palette.accentOnPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun LibraryMetaPill(label: String, bg: Color, fg: Color) {
    Box(
        modifier = Modifier
            .background(bg, CircleShape)
            .padding(horizontal = 8.dp, vertical = 3.5.dp)
    ) {
        Text(label, color = fg, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
private fun TemplatePreviewCard(
    item: CatalogItem,
    cached: Boolean,
    isOffline: Boolean,
    isBookmarked: Boolean,
    onToggleBookmark: () -> Unit,
    onClick: () -> Unit,
    onUse: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val base = Color(item.colorSeedHex)
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val hasThumbUrl = !item.thumbnailUrl.isNullOrBlank()
    var thumbBmp by remember(item.thumbnailUrl) {
        mutableStateOf<android.graphics.Bitmap?>(item.thumbnailUrl?.let { com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader.getCached(it) })
    }
    var thumbFailed by remember(item.thumbnailUrl) { mutableStateOf(false) }
    LaunchedEffect(item.thumbnailUrl) {
        val url = item.thumbnailUrl
        if (!url.isNullOrBlank()) {
            thumbFailed = false
            val loaded = com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader.load(url, ctx)
            thumbBmp = loaded
            thumbFailed = (loaded == null)
        } else {
            thumbBmp = null
            thumbFailed = true
        }
    }
    Surface(
        color = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(12.dp),
        shadowElevation = if (isDark) 0.dp else 1.dp,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(106.dp)
                    .background(
                        if (hasThumbUrl && !thumbFailed) {
                            Brush.linearGradient(
                                colors = listOf(lerp(Color(0xFF0F151D), base, 0.14f), Color(0xFF0A0E14))
                            )
                        } else {
                            Brush.linearGradient(
                                colors = listOf(lerp(base, Color.White, 0.14f), lerp(base, Color.Black, 0.44f))
                            )
                        }
                    ),
                contentAlignment = Alignment.Center
            ) {
                if (thumbBmp != null) {
                    Image(
                        bitmap = thumbBmp!!.asImageBitmap(),
                        contentDescription = item.title,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(8.dp)
                    )
                } else {
                    // Fallback tailored visual preview per catalog kind (muted while remote image loads)
                    Box(modifier = Modifier.graphicsLayer { alpha = if (hasThumbUrl && !thumbFailed) 0.42f else 1f }, contentAlignment = Alignment.Center) {
                        when (item.kind) {
                            CatalogKind.CAPTION_STYLE -> {
                                Box(
                                    modifier = Modifier
                                        .background(Color.Black.copy(alpha = 0.65f), RoundedCornerShape(6.dp))
                                        .padding(horizontal = 10.dp, vertical = 5.dp)
                                ) {
                                    Text("Hello world", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            CatalogKind.AUDIO -> {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    listOf(14, 28, 20, 38, 24, 32, 16).forEach { h ->
                                        Box(
                                            modifier = Modifier
                                                .width(4.dp)
                                                .height(h.dp)
                                                .clip(CircleShape)
                                                .background(Color.White.copy(alpha = 0.88f))
                                        )
                                    }
                                }
                            }
                            CatalogKind.FILTER -> {
                                Row(Modifier.fillMaxSize()) {
                                    Box(Modifier.weight(1f).fillMaxHeight().background(lerp(base, Color.Gray, 0.45f)))
                                    Box(Modifier.weight(1f).fillMaxHeight().background(lerp(base, Color(0xFF5AB8D4), 0.25f)))
                                }
                                Box(
                                    Modifier
                                        .width(1.5.dp)
                                        .fillMaxHeight()
                                        .background(Color.White.copy(alpha = 0.85f))
                                )
                            }
                            CatalogKind.STICKER, CatalogKind.VIDEO_EFFECT, CatalogKind.BODY_EFFECT, CatalogKind.TRANSITION -> {
                                val iconRes = when (item.kind) {
                                    CatalogKind.STICKER -> ClypraIcons.StickersTab
                                    CatalogKind.TRANSITION -> ClypraIcons.TransitionsTab
                                    else -> ClypraIcons.EffectsTab
                                }
                                Box(
                                    modifier = Modifier
                                        .size(48.dp)
                                        .clip(RoundedCornerShape(14.dp))
                                        .background(Color.White.copy(alpha = 0.16f)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(painter = painterResource(iconRes), contentDescription = null, tint = Color.White, modifier = Modifier.size(24.dp))
                                }
                            }
                            else -> {
                                Text(
                                    text = item.title,
                                    color = Color.White,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = (-0.2).sp,
                                    textAlign = TextAlign.Center,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.padding(horizontal = 12.dp)
                                )
                            }
                        }
                    }
                }

                // Bookmark toggle top-left
                Box(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(6.dp)
                        .size(26.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.52f))
                        .clickable(onClick = onToggleBookmark),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        if (isBookmarked) "★" else "☆",
                        color = if (isBookmarked) Color(0xFFFFD166) else Color.White.copy(alpha = 0.9f),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold
                    )
                }

                // Built-in / cached status dot top-right
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(7.dp)
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(if (cached) palette.success else Color.White.copy(alpha = 0.45f))
                )

                // Duration pill if audio/transition/stock clip
                item.durationSec?.let { dur ->
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(6.dp)
                            .background(Color.Black.copy(alpha = 0.72f), RoundedCornerShape(4.dp))
                            .padding(horizontal = 5.dp, vertical = 1.dp)
                    ) {
                        Text(
                            text = formatDurationBadge(dur),
                            color = Color.White,
                            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                        )
                    }
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        item.title,
                        color = palette.textPrimary,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        if (isOffline) "${item.category} · Saved" else "${item.category} · Online",
                        color = palette.textMuted,
                        fontSize = 10.5.sp,
                        maxLines = 1
                    )
                }
                Spacer(Modifier.width(6.dp))
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(palette.accentPrimary.copy(alpha = 0.14f))
                        .clickable(onClick = onUse)
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Text(
                        "Use",
                        color = palette.accentPrimary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }
    }
}
