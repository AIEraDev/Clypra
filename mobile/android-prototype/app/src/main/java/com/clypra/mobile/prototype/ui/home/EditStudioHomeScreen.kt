package com.clypra.mobile.prototype.ui.home

import android.graphics.Bitmap
import android.os.Build
import androidx.compose.ui.graphics.asImageBitmap
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.ui.components.ProjectPosterImage
import com.clypra.mobile.prototype.ui.editor.RustFilmstripCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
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
import com.clypra.mobile.prototype.ui.projects.ProjectsListScreen
import com.clypra.mobile.prototype.ui.settings.SettingsScreen
import com.clypra.mobile.prototype.ui.sheets.DebugScenarioModalSheet
import com.clypra.mobile.prototype.ui.sheets.NewProjectModalSheet
import com.clypra.mobile.prototype.ui.sheets.ProjectActionsSheet
import com.clypra.mobile.prototype.ui.templates.TemplatesHubScreen

/**
 * Flagship Mobile Studio Home — full-bleed atmospheric hero backdrop,
 * editorial heading, asymmetric bento CTAs, compact recent filmstrip,
 * and open borderless 3×3 creative tool grid using official desktop icons.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun EditStudioHomeScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val hairline = if (isDark) Color.White.copy(alpha = 0.12f) else palette.borderDefault
    val scrollState = rememberScrollState()

    val openOrCreateForTool: (EditorSheet, CatalogKind?) -> Unit = { sheet, catalogKind ->
        val existing = store.projects.firstOrNull()
        if (existing != null) {
            store.openProject(existing.id)
        } else {
            store.createProject("Quick Edit", store.defaultAspect, openPickerAfter = false)
        }
        if (catalogKind != null) {
            store.activeCatalogKind = catalogKind
        }
        store.activeSheet = sheet
    }

    val heroTopColor = if (isDark) Color(0xFF0E4A62) else Color(0xFFBCE9F7)
    val heroMidColor = if (isDark) Color(0xFF0D2B38) else Color(0xFFE0F4FA)
    val glowColor = if (isDark) Color(0xFF5AB8D4).copy(alpha = 0.30f) else Color(0xFF2A9EC0).copy(alpha = 0.24f)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
    ) {
        // Full-bleed atmospheric gradient extending behind the status bar
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(300.dp)
                .background(
                    Brush.verticalGradient(
                        0f to heroTopColor,
                        0.48f to heroMidColor,
                        1f to palette.bgCanvas
                    )
                )
        )
        // Soft top-right radial cyan studio bloom
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(260.dp)
                .background(
                    Brush.radialGradient(
                        colors = listOf(glowColor, Color.Transparent),
                        center = Offset(900f, 140f),
                        radius = 720f
                    )
                )
        )

        val headerScrollProgress = (scrollState.value / 80f).coerceIn(0f, 1f)
        val headerHairline = (if (isDark) Color.White else Color.Black).copy(alpha = 0.08f * headerScrollProgress)

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(scrollState)
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp)
                .padding(top = 66.dp, bottom = 96.dp)
        ) {
            // Equal-size borderless Bento Hero Cards
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                // Primary hero tile: high-contrast luminous studio surface
                val primaryBg = if (isDark) Color(0xFFEDF2F4) else Color(0xFFFFFFFF)
                val primaryFg = Color(0xFF0B0E12)
                Surface(
                    color = primaryBg,
                    shape = RoundedCornerShape(12.dp),
                    shadowElevation = if (isDark) 0.dp else 4.dp,
                    modifier = Modifier
                        .weight(1f)
                        .height(112.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable { store.showNewProjectSheet = true }
                ) {
                    Column(
                        modifier = Modifier.fillMaxSize().padding(14.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        Box(
                            modifier = Modifier
                                .size(36.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(primaryFg),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                painter = painterResource(ClypraIcons.LaunchPlus),
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                        Spacer(Modifier.height(10.dp))
                        Text(
                            text = "New project",
                            color = primaryFg,
                            fontSize = 15.sp,
                            lineHeight = 19.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = (-0.2).sp,
                            maxLines = 1
                        )
                    }
                }

                // Secondary borderless glass bento tile: Import media
                val secondaryBg = if (isDark) Color.White.copy(alpha = 0.08f) else Color.White
                Surface(
                    color = secondaryBg,
                    shape = RoundedCornerShape(12.dp),
                    shadowElevation = if (isDark) 0.dp else 4.dp,
                    modifier = Modifier
                        .weight(1f)
                        .height(112.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable {
                            store.createProject("Imported Edit", store.defaultAspect, openPickerAfter = true)
                        }
                ) {
                    Box(Modifier.fillMaxSize()) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .padding(top = 8.dp, end = 8.dp)
                                .background(
                                    palette.accentPrimary.copy(alpha = if (isDark) 0.22f else 0.14f),
                                    RoundedCornerShape(6.dp)
                                )
                                .padding(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Text(
                                text = "Media",
                                color = palette.accentPrimary,
                                fontSize = 9.5.sp,
                                lineHeight = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Column(
                            modifier = Modifier.fillMaxSize().padding(14.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(
                                        if (isDark) Color.White.copy(alpha = 0.12f)
                                        else Color(0xFF0B0E12).copy(alpha = 0.07f)
                                    ),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    painter = painterResource(ClypraIcons.LaunchImportMedia),
                                    contentDescription = null,
                                    tint = palette.textPrimary,
                                    modifier = Modifier.size(19.dp)
                                )
                            }
                            Spacer(Modifier.height(10.dp))
                            Text(
                                text = "Import",
                                color = palette.textPrimary,
                                fontSize = 15.sp,
                                lineHeight = 19.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = (-0.2).sp,
                                maxLines = 1
                            )
                        }
                    }
                }
            }

            // Optional compact crash-draft recovery banner
            val crashDraft = store.projects.firstOrNull { it.hasCrashDraft }
            if (crashDraft != null && !store.crashDraftDismissed) {
                Spacer(Modifier.height(14.dp))
                CrashDraftBanner(
                    crashDraft = crashDraft,
                    nowEpochMs = store.nowEpochMs,
                    onDismiss = {
                        store.crashDraftDismissed = true
                        store.showToast("Draft prompt dismissed")
                    },
                    onResume = {
                        store.crashDraftDismissed = true
                        store.openProject(crashDraft.id)
                    }
                )
            }

            // Cinema Storyboard Recent Projects Rail (with calm flagship empty card when no drafts exist yet)
            Spacer(Modifier.height(22.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Recent",
                        color = palette.textPrimary,
                        fontSize = 14.sp,
                        lineHeight = 18.sp,
                        fontWeight = FontWeight.SemiBold,
                        letterSpacing = (-0.15).sp
                    )
                    Text(
                        text = when (store.projects.size) {
                            0 -> "0 drafts"
                            1 -> "1 draft"
                            else -> "${store.projects.size} drafts"
                        },
                        color = palette.textMuted,
                        fontSize = 11.5.sp,
                        lineHeight = 15.sp,
                        fontWeight = FontWeight.Normal
                    )
                }
                if (store.projects.isNotEmpty()) {
                    Text(
                        text = "All projects ›",
                        color = palette.accentPrimary,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .clickable { store.homeTab = HomeTab.PROJECTS }
                            .padding(horizontal = 4.dp, vertical = 2.dp)
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            if (store.projects.isEmpty()) {
                Surface(
                    color = if (isDark) Color.White.copy(alpha = 0.04f) else Color.White,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(0.5.dp, if (isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .clickable { store.showNewProjectSheet = true }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(palette.accentPrimary.copy(alpha = 0.12f))
                                .border(0.75.dp, palette.accentPrimary.copy(alpha = 0.20f), RoundedCornerShape(12.dp)),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                painter = painterResource(ClypraIcons.Folder),
                                contentDescription = null,
                                tint = palette.accentPrimary,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                "No drafts yet",
                                color = palette.textPrimary,
                                fontSize = 13.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                "Edits save here automatically.",
                                color = palette.textMuted,
                                fontSize = 11.5.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Box(
                            modifier = Modifier
                                .height(30.dp)
                                .clip(CircleShape)
                                .background(palette.accentPrimary.copy(alpha = 0.14f))
                                .padding(horizontal = 12.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                "Start",
                                color = palette.accentPrimary,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            } else {
                val recentListState = rememberLazyListState()
                val recentScope = rememberCoroutineScope()
                val canScrollLeft by remember { derivedStateOf { recentListState.canScrollBackward } }
                val canScrollRight by remember { derivedStateOf { recentListState.canScrollForward } }
                val edgeButtonBg = if (isDark) Color(0xFF1A222C).copy(alpha = 0.88f) else Color.White.copy(alpha = 0.90f)

                Box(modifier = Modifier.fillMaxWidth()) {
                    LazyRow(
                        state = recentListState,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        items(
                            filterAndSortProjects(
                                store.projects,
                                "",
                                com.clypra.mobile.prototype.logic.ProjectFilter.ALL,
                                sortByName = false
                            ).take(6),
                            key = { it.id }
                        ) { proj ->
                            RecentStripThumbnail(
                                store = store,
                                project = proj,
                                durationLabel = store.formatTimecode(proj.totalDurationSec),
                                onClick = { store.openProject(proj.id) },
                                onMoreClick = { store.projectMenuTarget = proj }
                            )
                        }
                    }

                    // Positioned left-edge scroll-back button
                    androidx.compose.animation.AnimatedVisibility(
                        visible = canScrollLeft,
                        enter = fadeIn(tween(150)),
                        exit = fadeOut(tween(150)),
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(top = 18.dp)
                            .size(width = 30.dp, height = 46.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .clip(RoundedCornerShape(10.dp))
                                .background(edgeButtonBg)
                                .clickable {
                                    recentScope.launch {
                                        recentListState.animateScrollBy(-460f)
                                    }
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowLeft,
                                contentDescription = "Scroll recent projects left",
                                tint = palette.textPrimary,
                                modifier = Modifier.size(22.dp)
                            )
                        }
                    }

                    // Positioned right-edge scroll-forward button (scrolls rail forward, never navigates away)
                    androidx.compose.animation.AnimatedVisibility(
                        visible = canScrollRight,
                        enter = fadeIn(tween(150)),
                        exit = fadeOut(tween(150)),
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(top = 18.dp)
                            .size(width = 30.dp, height = 46.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .clip(RoundedCornerShape(10.dp))
                                .background(edgeButtonBg)
                                .clickable {
                                    recentScope.launch {
                                        recentListState.animateScrollBy(460f)
                                    }
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                contentDescription = "Scroll recent projects right",
                                tint = palette.textPrimary,
                                modifier = Modifier.size(22.dp)
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(22.dp))

            // Studio Bento Tiles (Option B) — 2×4 borderless grid + full-width To Desktop tile
            Text(
                text = "Tools",
                color = palette.textPrimary,
                fontSize = 14.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = (-0.15).sp
            )
            Spacer(Modifier.height(10.dp))

            val bentoRows = listOf(
                listOf(
                    ToolBentoItem(ClypraIcons.LaunchTemplates, "Library", "FX & assets", palette.accentPrimary) {
                        store.homeTab = HomeTab.TEMPLATES
                    },
                    ToolBentoItem(ClypraIcons.LaunchCameraBooth, "Camera", "In-app shoot", Color(0xFFE26061)) {
                        store.homeTab = HomeTab.CAPTURE
                    }
                ),
                listOf(
                    ToolBentoItem(ClypraIcons.EffectsTab, "Effects", "Glow & lens", Color(0xFF8B5CF6)) {
                        openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.VIDEO_EFFECT)
                    },
                    ToolBentoItem(ClypraIcons.FiltersTab, "Filters", "Color LUTs", Color(0xFFD98A36)) {
                        openOrCreateForTool(EditorSheet.FILTERS, CatalogKind.FILTER)
                    }
                ),
                listOf(
                    ToolBentoItem(ClypraIcons.StickersTab, "Stickers", "Badges & icons", Color(0xFF4FB39A)) {
                        openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.STICKER)
                    },
                    ToolBentoItem(ClypraIcons.AudioTab, "Audio", "Music & VO", Color(0xFF2EA88C)) {
                        openOrCreateForTool(EditorSheet.AUDIO, null)
                    }
                )
            )

            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                bentoRows.forEach { row ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        row.forEach { item ->
                            ToolBentoCard(
                                item = item,
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    ToolBentoCard(
                        item = ToolBentoItem(ClypraIcons.TextTab, "Text styles", "Titles & FX", Color(0xFF3B82F6)) {
                            openOrCreateForTool(EditorSheet.TEXT, null)
                            store.preferredTextStudioTab = "effects"
                        },
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(Modifier.weight(1f))
                }
                // Full-width featured transfer tile (prevents orphan grid slot)
                ToolBentoCard(
                    item = ToolBentoItem(
                        iconRes = ClypraIcons.LaunchPhoneTransfer,
                        label = "To Desktop",
                        subtitle = "Send project via LocalSend v2",
                        accent = palette.accentPrimary
                    ) {
                        store.activeSheet = EditorSheet.SEND_TO_DESKTOP
                    },
                    trailingChevron = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        // Sticky top header — transparent over hero at scroll 0, solid opaque canvas backdrop on scroll
        Column(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .background(palette.bgCanvas.copy(alpha = headerScrollProgress))
                .statusBarsPadding()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    contentAlignment = Alignment.CenterStart,
                    modifier = Modifier
                        .height(36.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .combinedClickable(
                            onClick = {},
                            onLongClick = { }
                        )
                        .padding(horizontal = 2.dp)
                ) {
                    Image(
                        painter = painterResource(R.drawable.clypra_mark),
                        contentDescription = "Clypra",
                        contentScale = ContentScale.Fit,
                        colorFilter = ColorFilter.tint(palette.textPrimary),
                        modifier = Modifier.height(28.dp)
                    )
                }
                Spacer(Modifier.weight(1f))
                val glassBg = if (isDark) Color.White.copy(alpha = 0.11f) else Color.White.copy(alpha = 0.72f)
                var searchBtnCenter by remember { mutableStateOf(Offset.Unspecified) }
                Box(
                    modifier = Modifier.onGloballyPositioned { coords ->
                        val pos = coords.positionInRoot()
                        searchBtnCenter = Offset(pos.x + coords.size.width / 2f, pos.y + coords.size.height / 2f)
                    }
                ) {
                    HeaderCircleButton(
                        iconRes = ClypraIcons.Search,
                        contentDescription = "Search projects, effects, commands",
                        bg = glassBg,
                        tint = palette.textPrimary,
                        onClick = { store.openSpotlight(searchBtnCenter) }
                    )
                }
                Spacer(Modifier.width(8.dp))
                AnimatedThemeToggleButton(
                    darkTheme = isDark,
                    bg = glassBg,
                    tint = palette.textPrimary,
                    onToggleFrom = { origin -> store.toggleTheme(targetDark = !isDark, origin = origin) }
                )
            }
            HorizontalDivider(thickness = 0.5.dp, color = headerHairline)
        }
    }
}

private data class ToolBentoItem(
    @DrawableRes val iconRes: Int,
    val label: String,
    val subtitle: String,
    val accent: Color,
    val onClick: () -> Unit
)

@Composable
private fun ToolBentoCard(
    item: ToolBentoItem,
    modifier: Modifier = Modifier,
    trailingChevron: Boolean = false
) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val cardBg = if (isDark) palette.surfaceCard else Color.White
    val iconChipBg = item.accent.copy(alpha = if (isDark) 0.15f else 0.12f)

    Surface(
        color = cardBg,
        shape = RoundedCornerShape(12.dp),
        shadowElevation = if (isDark) 0.dp else 1.dp,
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = ripple(bounded = true, color = item.accent.copy(alpha = 0.22f)),
                onClick = item.onClick
            )
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(iconChipBg),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(item.iconRes),
                    contentDescription = null,
                    tint = item.accent,
                    modifier = Modifier.size(19.dp)
                )
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    text = item.label,
                    color = palette.textPrimary,
                    fontSize = 13.sp,
                    lineHeight = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = item.subtitle,
                    color = palette.textMuted,
                    fontSize = 11.sp,
                    lineHeight = 14.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (trailingChevron) {
                Icon(
                    imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                    contentDescription = null,
                    tint = palette.textMuted,
                    modifier = Modifier.size(18.dp)
                )
            }
        }
    }
}


@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RecentStripThumbnail(
    store: PrototypeStore,
    project: Project,
    durationLabel: String,
    onClick: () -> Unit,
    onMoreClick: () -> Unit
) {
    val palette = LocalClypraPalette.current

    Column(
        modifier = Modifier
            .width(152.dp)
            .combinedClickable(onClick = onClick, onLongClick = onMoreClick)
            .semantics { contentDescription = "Open project ${project.name}" }
    ) {
        // Clean widescreen 16:9 borderless live-synced project poster thumbnail
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(86.dp)
                .clip(RoundedCornerShape(10.dp))
        ) {
            ProjectPosterImage(
                store = store,
                project = project,
                modifier = Modifier.fillMaxSize()
            )
            // Missing clip amber warning chip (top-right)
            if (project.missingAssetCount > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .background(Color.Black.copy(alpha = 0.65f), RoundedCornerShape(5.dp))
                        .padding(4.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Outlined.WarningAmber,
                        contentDescription = "Missing media",
                        tint = palette.warning,
                        modifier = Modifier.size(12.dp)
                    )
                }
            }
            // Bottom-right tabular duration pill
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(6.dp)
                    .background(Color.Black.copy(alpha = 0.74f), RoundedCornerShape(4.dp))
                    .padding(horizontal = 5.dp, vertical = 2.dp)
            ) {
                Text(
                    text = durationLabel,
                    color = Color.White,
                    style = TextStyle(
                        fontFamily = FontFamily.Monospace,
                        fontSize = 9.5.sp,
                        lineHeight = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        fontFeatureSettings = "tnum"
                    )
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        // Clean 2-line metadata + options menu below the thumbnail
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 2.dp),
            verticalAlignment = Alignment.Top
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    text = project.name,
                    color = palette.textPrimary,
                    fontSize = 12.5.sp,
                    lineHeight = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${project.aspectRatio} · ${project.displayUpdatedAt(store.nowEpochMs)}",
                    color = palette.textMuted,
                    fontSize = 11.sp,
                    lineHeight = 14.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Box(
                modifier = Modifier
                    .size(26.dp)
                    .clip(CircleShape)
                    .clickable(onClick = onMoreClick),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.More),
                    contentDescription = "Project options",
                    tint = palette.textMuted,
                    modifier = Modifier.size(15.dp)
                )
            }
        }
    }
}

@Composable
private fun CrashDraftBanner(
    crashDraft: Project,
    nowEpochMs: Long,
    onDismiss: () -> Unit,
    onResume: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val baseSeed = crashDraft.clips.firstOrNull()?.let { Color(it.colorSeedHex) } ?: Color(0xFF2B4A62)
    val surfaceBg = if (palette.isDark) palette.surfaceRaised else palette.surfaceCard
    val dismissBg = if (palette.isDark) Color.White.copy(alpha = 0.08f) else palette.surfaceRaised

    Surface(
        color = surfaceBg,
        shape = RoundedCornerShape(12.dp),
        shadowElevation = if (palette.isDark) 0.dp else 3.dp,
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(
                            Brush.linearGradient(
                                colors = listOf(lerp(baseSeed, Color.White, 0.14f), lerp(baseSeed, Color.Black, 0.42f))
                            )
                        ),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.Video),
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.85f),
                        modifier = Modifier.size(18.dp)
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = "Autosaved draft ready",
                        color = palette.textPrimary,
                        fontSize = 14.sp,
                        lineHeight = 18.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "${crashDraft.name} · ${crashDraft.displayUpdatedAt(nowEpochMs)}",
                        color = palette.textMuted,
                        fontSize = 12.sp,
                        lineHeight = 15.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Button(
                    onClick = onDismiss,
                    modifier = Modifier
                        .weight(1f)
                        .height(38.dp),
                    shape = RoundedCornerShape(8.dp),
                    elevation = ButtonDefaults.buttonElevation(defaultElevation = 0.dp, pressedElevation = 0.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = dismissBg,
                        contentColor = palette.textPrimary
                    )
                ) {
                    Text("Dismiss", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                }
                Button(
                    onClick = onResume,
                    modifier = Modifier
                        .weight(1.3f)
                        .height(38.dp),
                    shape = RoundedCornerShape(8.dp),
                    elevation = ButtonDefaults.buttonElevation(defaultElevation = 0.dp, pressedElevation = 0.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = palette.accentPrimary,
                        contentColor = palette.accentOnPrimary
                    )
                ) {
                    Text("Resume editing", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
