package com.clypra.mobile.prototype.ui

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
import com.clypra.mobile.prototype.model.DummyFixtures
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.HomeTab
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.ClypraSpacing
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val PRIMARY_NAV_TABS = listOf(
    HomeTab.EDIT,
    HomeTab.TEMPLATES,
    HomeTab.PROJECTS,
    HomeTab.SETTINGS
)

@Composable
fun HomeShell(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    LaunchedEffect(store.scenario.slowLoad) {
        if (store.scenario.slowLoad) {
            store.isHomeLoading = true
            delay(1200L)
            store.isHomeLoading = false
        }
    }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
    ) {
        val isTablet = maxWidth >= 840.dp
        val isMedium = maxWidth >= 600.dp
        val hairline = if (palette.isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
        val spotlightDepthBlur by animateDpAsState(
            targetValue = if (store.showSpotlightSearch && !store.scenario.reduceMotion) 14.dp else 0.dp,
            animationSpec = tween(durationMillis = 220),
            label = "SpotlightBgBlur"
        )
        val spotlightDepthScale by animateFloatAsState(
            targetValue = if (store.showSpotlightSearch && !store.scenario.reduceMotion) 0.975f else 1f,
            animationSpec = tween(durationMillis = 240),
            label = "SpotlightBgScale"
        )

        val contentModifier = Modifier
            .fillMaxSize()
            .graphicsLayer {
                scaleX = spotlightDepthScale
                scaleY = spotlightDepthScale
            }
            .then(
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && spotlightDepthBlur > 0.dp) {
                    Modifier.blur(spotlightDepthBlur)
                } else {
                    Modifier
                }
            )

        if (isTablet) {
            Row(contentModifier) {
                NavigationRail(
                    containerColor = palette.surfaceCard,
                    modifier = Modifier.statusBarsPadding().navigationBarsPadding()
                ) {
                    Spacer(Modifier.height(ClypraSpacing.lg))
                    PRIMARY_NAV_TABS.forEach { tab ->
                        val selected = store.homeTab == tab
                        NavigationRailItem(
                            selected = selected,
                            onClick = { store.homeTab = tab },
                            colors = NavigationRailItemDefaults.colors(
                                selectedIconColor = palette.accentPrimary,
                                selectedTextColor = palette.accentPrimary,
                                indicatorColor = palette.accentPrimary.copy(alpha = 0.14f),
                                unselectedIconColor = palette.textMuted,
                                unselectedTextColor = palette.textMuted
                            ),
                            icon = {
                                Icon(
                                    painter = painterResource(tabIconRes(tab)),
                                    contentDescription = tabLabel(tab),
                                    modifier = Modifier.size(21.dp)
                                )
                            },
                            label = { Text(tabLabel(tab), fontSize = 11.sp, fontWeight = FontWeight.Medium) }
                        )
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight()) {
                    HomeTabContent(store, columns = 3)
                }
            }
        } else {
            Box(contentModifier) {
                HomeTabContent(store, columns = if (isMedium) 2 else 1)
                if (store.homeTab != HomeTab.CAPTURE) {
                    ClypraBottomNavBar(
                        activeTab = store.homeTab,
                        hapticsEnabled = store.scenario.hapticsEnabled,
                        reduceMotion = store.scenario.reduceMotion,
                        onSelect = { store.homeTab = it },
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .navigationBarsPadding()
                            .padding(horizontal = 18.dp, vertical = 10.dp)
                    )
                }
            }
        }

        if (store.showNewProjectSheet) {
            NewProjectModalSheet(store)
        }
        store.projectMenuTarget?.let { target ->
            ProjectActionsSheet(store, target)
        }
        store.deleteProjectConfirmTarget?.let { target ->
            AlertDialog(
                onDismissRequest = { store.deleteProjectConfirmTarget = null },
                title = { Text("Delete project?", fontSize = 17.sp, fontWeight = FontWeight.Bold) },
                text = {
                    Text(
                        "\"${target.name}\" and its timeline edits will be permanently removed.",
                        fontSize = 13.5.sp
                    )
                },
                confirmButton = {
                    Button(
                        onClick = { store.deleteProject(target) },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.danger,
                            contentColor = palette.onDanger
                        )
                    ) { Text("Delete", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
                },
                dismissButton = {
                    TextButton(onClick = { store.deleteProjectConfirmTarget = null }) {
                        Text("Cancel", fontSize = 13.5.sp)
                    }
                }
            )
        }
        if (store.activeSheet == EditorSheet.SEND_TO_DESKTOP) {
            SendToDesktopModalSheet(store)
        }
        if (store.showDebugMenu) {
            DebugScenarioModalSheet(store)
        }
        SpotlightSearchOverlay(store)
    }
}

@Composable
private fun ClypraBottomNavBar(
    activeTab: HomeTab,
    hapticsEnabled: Boolean,
    reduceMotion: Boolean,
    onSelect: (HomeTab) -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val haptic = LocalHapticFeedback.current
    val activeIdx = PRIMARY_NAV_TABS.indexOf(activeTab).coerceAtLeast(0)
    val islandBg = if (isDark) Color(0xFF161E27) else Color.White
    val rimColor = if (isDark) Color.White.copy(alpha = 0.09f) else Color(0xFF111827).copy(alpha = 0.08f)
    val pillBg = palette.accentPrimary.copy(alpha = if (isDark) 0.17f else 0.14f)

    Surface(
        color = islandBg,
        shape = CircleShape,
        border = BorderStroke(0.5.dp, rimColor),
        shadowElevation = 3.dp,
        modifier = modifier
            .fillMaxWidth()
            .height(60.dp)
    ) {
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .padding(5.dp)
        ) {
            val slotWidth = maxWidth / PRIMARY_NAV_TABS.size
            val indicatorOffsetX by animateDpAsState(
                targetValue = slotWidth * activeIdx,
                animationSpec = if (reduceMotion) {
                    tween(durationMillis = 120)
                } else {
                    spring(dampingRatio = 0.78f, stiffness = Spring.StiffnessMediumLow)
                },
                label = "BottomNavPillX"
            )

            // Gliding spring cyan capsule highlight
            Box(
                modifier = Modifier
                    .offset(x = indicatorOffsetX)
                    .width(slotWidth)
                    .fillMaxHeight()
                    .clip(CircleShape)
                    .background(pillBg)
            )

            Row(
                modifier = Modifier.fillMaxSize(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                PRIMARY_NAV_TABS.forEach { tab ->
                    val selected = activeTab == tab
                    val tint = if (selected) palette.accentPrimary else palette.textMuted
                    val labelColor = if (selected) palette.textPrimary else palette.textMuted
                    val iconScale by animateFloatAsState(
                        targetValue = if (selected && !reduceMotion) 1.08f else 1f,
                        animationSpec = spring(dampingRatio = 0.62f, stiffness = 420f),
                        label = "BottomNavIconScale"
                    )

                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .clip(CircleShape)
                            .clickable(
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                onClick = {
                                    if (!selected && hapticsEnabled) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    }
                                    onSelect(tab)
                                }
                            ),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        Icon(
                            painter = painterResource(tabIconRes(tab)),
                            contentDescription = tabLabel(tab),
                            tint = tint,
                            modifier = Modifier
                                .size(20.dp)
                                .graphicsLayer {
                                    scaleX = iconScale
                                    scaleY = iconScale
                                }
                        )
                        Spacer(Modifier.height(3.dp))
                        Text(
                            text = tabLabel(tab),
                            color = labelColor,
                            fontSize = 10.sp,
                            lineHeight = 12.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 1
                        )
                    }
                }
            }
        }
    }
}

@DrawableRes
private fun tabIconRes(tab: HomeTab): Int = when (tab) {
    HomeTab.EDIT -> ClypraIcons.Scissors
    HomeTab.TEMPLATES -> ClypraIcons.LaunchTemplates
    HomeTab.PROJECTS -> ClypraIcons.Folder
    HomeTab.CAPTURE -> ClypraIcons.LaunchCameraBooth
    HomeTab.SETTINGS -> ClypraIcons.Settings
}

private fun tabLabel(tab: HomeTab): String = when (tab) {
    HomeTab.EDIT -> "Edit"
    HomeTab.TEMPLATES -> "Templates"
    HomeTab.PROJECTS -> "Projects"
    HomeTab.CAPTURE -> "Capture"
    HomeTab.SETTINGS -> "Settings"
}

@Composable
private fun HomeTabContent(store: PrototypeStore, columns: Int) {
    when (store.homeTab) {
        HomeTab.EDIT -> EditStudioHomeScreen(store)
        HomeTab.TEMPLATES -> TemplatesHubScreen(store, columns = if (columns == 1) 2 else columns)
        HomeTab.PROJECTS -> ProjectsListScreen(store, columns)
        HomeTab.CAPTURE -> CaptureScreen(store)
        HomeTab.SETTINGS -> SettingsScreen(store)
    }
}

/**
 * Flagship Mobile Studio Home — full-bleed atmospheric hero backdrop,
 * editorial heading, asymmetric bento CTAs, compact recent filmstrip,
 * and open borderless 3×3 creative tool grid using official desktop icons.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun EditStudioHomeScreen(store: PrototypeStore) {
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
                val secondaryBg = if (isDark) Color.White.copy(alpha = 0.08f) else Color.White.copy(alpha = 0.92f)
                Surface(
                    color = secondaryBg,
                    shape = RoundedCornerShape(12.dp),
                    shadowElevation = if (isDark) 0.dp else 2.dp,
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
                                fontSize = 14.5.sp,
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

            // Cinema Storyboard Recent Projects Rail
            if (store.projects.isNotEmpty()) {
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
                            text = if (store.projects.size == 1) "1 draft" else "${store.projects.size} drafts",
                            color = palette.textMuted,
                            fontSize = 11.5.sp,
                            lineHeight = 15.sp,
                            fontWeight = FontWeight.Normal
                        )
                    }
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
                Spacer(Modifier.height(10.dp))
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
                        items(store.projects.take(6), key = { it.id }) { proj ->
                            RecentStripThumbnail(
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
                            .size(width = 36.dp, height = 86.dp)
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
                            .size(width = 36.dp, height = 86.dp)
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
                    ToolBentoItem(ClypraIcons.LaunchTemplates, "Templates", "Ready openers", palette.accentPrimary) {
                        store.homeTab = HomeTab.TEMPLATES
                    },
                    ToolBentoItem(ClypraIcons.CaptionsTab, "Captions", "Auto subtitle", Color(0xFFC06CC6)) {
                        openOrCreateForTool(EditorSheet.CAPTIONS, null)
                    }
                ),
                listOf(
                    ToolBentoItem(ClypraIcons.LaunchCameraBooth, "Camera", "In-app shoot", Color(0xFFE26061)) {
                        store.homeTab = HomeTab.CAPTURE
                    },
                    ToolBentoItem(ClypraIcons.EffectsTab, "Effects", "Glow & lens", Color(0xFF8B5CF6)) {
                        openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.VIDEO_EFFECT)
                    }
                ),
                listOf(
                    ToolBentoItem(ClypraIcons.FiltersTab, "Filters", "Color LUTs", Color(0xFFD98A36)) {
                        openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.FILTER)
                    },
                    ToolBentoItem(ClypraIcons.StickersTab, "Stickers", "Badges & icons", Color(0xFF4FB39A)) {
                        openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.STICKER)
                    }
                ),
                listOf(
                    ToolBentoItem(ClypraIcons.AudioTab, "Audio", "Music & SFX", Color(0xFF2EA88C)) {
                        openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.AUDIO)
                    },
                    ToolBentoItem(ClypraIcons.TextTab, "Text styles", "Titles & FX", Color(0xFF3B82F6)) {
                        openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.TEXT_EFFECT)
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
                            onLongClick = { store.showDebugMenu = true }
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

@Composable
private fun HeaderCircleButton(
    @DrawableRes iconRes: Int,
    contentDescription: String,
    bg: Color,
    tint: Color,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .size(36.dp)
            .clip(CircleShape)
            .background(bg)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = contentDescription,
            tint = tint,
            modifier = Modifier.size(18.dp)
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RecentStripThumbnail(
    project: Project,
    durationLabel: String,
    onClick: () -> Unit,
    onMoreClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val baseSeed = project.clips.firstOrNull()?.let { Color(it.colorSeedHex) } ?: Color(0xFF2B3540)
    val topColor = lerp(baseSeed, Color.White, 0.14f)
    val bottomColor = lerp(baseSeed, Color.Black, 0.44f)

    Column(
        modifier = Modifier
            .width(152.dp)
            .combinedClickable(onClick = onClick, onLongClick = onMoreClick)
            .semantics { contentDescription = "Open project ${project.name}" }
    ) {
        // Clean widescreen 16:9 borderless thumbnail
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(86.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(Brush.linearGradient(colors = listOf(topColor, bottomColor)))
        ) {
            Icon(
                painter = painterResource(ClypraIcons.Play),
                contentDescription = null,
                tint = Color.White.copy(alpha = 0.24f),
                modifier = Modifier
                    .align(Alignment.Center)
                    .size(22.dp)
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
                    text = "${project.aspectRatio} · ${project.updatedAtLabel}",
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
                        text = "${crashDraft.name} · ${crashDraft.updatedAtLabel}",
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

/**
 * Dedicated Templates discovery tab powered directly by CatalogRepository
 * (TEXT_TEMPLATE, TEXT_EFFECT, CAPTION_STYLE).
 */
@Composable
private fun TemplatesHubScreen(store: PrototypeStore, columns: Int) {
    val palette = LocalClypraPalette.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    var selectedKind by remember { mutableStateOf(CatalogKind.TEXT_TEMPLATE) }
    val kinds = listOf(
        CatalogKind.TEXT_TEMPLATE to "Templates",
        CatalogKind.TEXT_EFFECT to "Text FX",
        CatalogKind.CAPTION_STYLE to "Captions"
    )
    val fetchResult = remember(selectedKind, store.scenario.isOnline) {
        store.catalogRepo.fetch(selectedKind, store.scenario.isOnline)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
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
                "Templates",
                color = palette.textPrimary,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.4).sp
            )
            Spacer(Modifier.weight(1f))
            if (fetchResult.isFromOfflineCache) {
                Box(
                    modifier = Modifier
                        .background(palette.warning.copy(alpha = 0.14f), RoundedCornerShape(6.dp))
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Text(
                        "Offline cache",
                        color = palette.warning,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            kinds.forEach { (kind, label) ->
                val active = selectedKind == kind
                Surface(
                    color = if (active) palette.textPrimary else palette.surfaceRaised,
                    shape = RoundedCornerShape(ClypraRadius.pill),
                    modifier = Modifier
                        .height(34.dp)
                        .clip(RoundedCornerShape(ClypraRadius.pill))
                        .clickable { selectedKind = kind }
                ) {
                    Box(Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        Text(
                            label,
                            color = if (active) palette.bgCanvas else palette.textMuted,
                            fontSize = 12.5.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(14.dp))

        LazyVerticalGrid(
            columns = GridCells.Fixed(columns),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            contentPadding = PaddingValues(bottom = 104.dp)
        ) {
            items(fetchResult.items, key = { it.id }) { item ->
                TemplatePreviewCard(item = item, hairline = hairline) {
                    val existing = store.projects.firstOrNull()
                    if (existing != null) {
                        store.openProject(existing.id)
                    } else {
                        store.createProject(item.title, store.defaultAspect, openPickerAfter = false)
                    }
                    store.applyCatalogItem(item)
                }
            }
        }
    }
}

@Composable
private fun TemplatePreviewCard(
    item: CatalogItem,
    hairline: Color,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val base = Color(item.colorSeedHex)
    Surface(
        color = palette.surfaceCard,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(0.5.dp, hairline),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(110.dp)
                    .background(
                        Brush.linearGradient(
                            colors = listOf(lerp(base, Color.White, 0.14f), lerp(base, Color.Black, 0.45f))
                        )
                    ),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = item.title,
                    color = Color.White,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.2).sp,
                    textAlign = TextAlign.Center,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 12.dp)
                )
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        item.title,
                        color = palette.textPrimary,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        item.category,
                        color = palette.textMuted,
                        fontSize = 10.5.sp,
                        maxLines = 1
                    )
                }
                Text(
                    "Use",
                    color = palette.accentPrimary,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}

/**
 * Full Recent Projects management view (search, duplicate, send to desktop, delete).
 */
@Composable
private fun ProjectsListScreen(store: PrototypeStore, columns: Int) {
    val palette = LocalClypraPalette.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    var showSearch by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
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
                "Projects",
                color = palette.textPrimary,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.4).sp
            )
            Spacer(Modifier.width(8.dp))
            Text(
                if (store.projects.size == 1) "1 draft" else "${store.projects.size} drafts",
                color = palette.textMuted,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium
            )
            Spacer(Modifier.weight(1f))
            var projSearchCenter by remember { mutableStateOf(Offset.Unspecified) }
            IconButton(
                onClick = { store.openSpotlight(projSearchCenter) },
                modifier = Modifier
                    .size(40.dp)
                    .onGloballyPositioned { coords ->
                        val pos = coords.positionInRoot()
                        projSearchCenter = Offset(pos.x + coords.size.width / 2f, pos.y + coords.size.height / 2f)
                    }
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.Search),
                    contentDescription = "Search projects, effects, commands",
                    tint = palette.textPrimary,
                    modifier = Modifier.size(19.dp)
                )
            }
            IconButton(
                onClick = { store.showNewProjectSheet = true },
                modifier = Modifier.size(40.dp)
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.LaunchPlus),
                    contentDescription = "New project",
                    tint = palette.accentPrimary,
                    modifier = Modifier.size(20.dp)
                )
            }
        }

        if (showSearch) {
            OutlinedTextField(
                value = store.searchQuery,
                onValueChange = { store.searchQuery = it },
                placeholder = { Text("Search projects", fontSize = 13.5.sp, color = palette.textMuted) },
                singleLine = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 10.dp)
            )
        }

        val filtered = store.projects.filter {
            store.searchQuery.isBlank() || it.name.contains(store.searchQuery, ignoreCase = true)
        }

        Spacer(Modifier.height(4.dp))

        if (store.isHomeLoading) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                repeat(3) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(72.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(palette.surfaceRaised)
                    )
                }
            }
        } else if (filtered.isEmpty()) {
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(0.5.dp, hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.Folder),
                        contentDescription = null,
                        tint = palette.textMuted,
                        modifier = Modifier.size(32.dp)
                    )
                    Spacer(Modifier.height(8.dp))
                    Text("No projects yet", color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Create a blank timeline or import clips from your phone.",
                        color = palette.textMuted,
                        fontSize = 12.5.sp,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = { store.showNewProjectSheet = true },
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                    ) { Text("New Project", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(columns),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                contentPadding = PaddingValues(bottom = 104.dp)
            ) {
                items(filtered, key = { it.id }) { proj ->
                    ProjectCard(
                        project = proj,
                        durationLabel = store.formatTimecode(proj.totalDurationSec),
                        hairline = hairline,
                        onClick = { store.openProject(proj.id) },
                        onLongClick = { store.projectMenuTarget = proj }
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ProjectCard(
    project: Project,
    durationLabel: String,
    hairline: Color,
    onClick: () -> Unit,
    onLongClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val baseSeed = project.clips.firstOrNull()?.let { Color(it.colorSeedHex) } ?: palette.surfaceRaised
    val tracksLabel = if (project.tracks.size == 1) "1 track" else "${project.tracks.size} tracks"
    val missingLabel = if (project.missingAssetCount == 1) "1 missing clip" else "${project.missingAssetCount} missing clips"

    Surface(
        color = palette.surfaceCard,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(0.5.dp, hairline),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .semantics { contentDescription = "Open project ${project.name}" }
    ) {
        Row(
            modifier = Modifier.padding(start = 10.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(width = 84.dp, height = 52.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(
                        Brush.linearGradient(
                            colors = listOf(lerp(baseSeed, Color.White, 0.12f), lerp(baseSeed, Color.Black, 0.38f))
                        )
                    )
            ) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(4.dp)
                        .background(Color.Black.copy(alpha = 0.72f), RoundedCornerShape(4.dp))
                        .padding(horizontal = 4.dp, vertical = 1.dp)
                ) {
                    Text(
                        text = durationLabel,
                        color = Color.White,
                        style = TextStyle(
                            fontFamily = FontFamily.Monospace,
                            fontSize = 9.5.sp,
                            lineHeight = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            fontFeatureSettings = "tnum"
                        )
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Text(
                    text = project.name,
                    color = palette.textPrimary,
                    fontSize = 14.5.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = (-0.1).sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${project.aspectRatio} · $tracksLabel · ${project.updatedAtLabel}",
                    color = palette.textMuted,
                    fontSize = 11.5.sp,
                    lineHeight = 15.sp,
                    fontWeight = FontWeight.Normal,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (project.missingAssetCount > 0) {
                    Row(
                        modifier = Modifier
                            .background(palette.warning.copy(alpha = 0.12f), RoundedCornerShape(5.dp))
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            Icons.Outlined.WarningAmber,
                            contentDescription = null,
                            tint = palette.warning,
                            modifier = Modifier.size(11.dp)
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            text = missingLabel,
                            color = palette.warning,
                            fontSize = 10.5.sp,
                            lineHeight = 13.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1
                        )
                    }
                }
            }
            IconButton(
                onClick = onLongClick,
                modifier = Modifier.size(40.dp)
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.More),
                    contentDescription = "Project options",
                    tint = palette.textMuted,
                    modifier = Modifier.size(18.dp)
                )
            }
        }
    }
}

@Composable
private fun CaptureScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    LaunchedEffect(store.isRecordingVideo) {
        while (store.isRecordingVideo) {
            delay(1000L)
            store.captureSeconds++
        }
    }

    if (!store.scenario.permissionsGranted) {
        Box(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(ClypraSpacing.xl),
            contentAlignment = Alignment.Center
        ) {
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(ClypraRadius.lg),
                border = BorderStroke(0.5.dp, palette.borderDefault)
            ) {
                Column(Modifier.padding(ClypraSpacing.xl), horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(
                        painter = painterResource(ClypraIcons.LaunchCameraBooth),
                        contentDescription = null,
                        tint = palette.warning,
                        modifier = Modifier.size(40.dp)
                    )
                    Spacer(Modifier.height(ClypraSpacing.md))
                    Text("Camera & Microphone Needed", color = palette.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(ClypraSpacing.xs))
                    Text(
                        "Allow camera access to record clips directly into your timeline.",
                        color = palette.textMuted,
                        fontSize = 13.sp,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(ClypraSpacing.lg))
                    Button(
                        onClick = {
                            store.scenario = store.scenario.copy(permissionsGranted = true)
                            store.showToast("Camera & Microphone permission granted")
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                    ) { Text("Allow Access", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
                    TextButton(onClick = { store.homeTab = HomeTab.EDIT }) {
                        Text("Back to Home", fontSize = 13.sp)
                    }
                }
            }
        }
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgPreview)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(ClypraSpacing.lg),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { store.isRecordingVideo = false; store.homeTab = HomeTab.EDIT }) {
                Icon(
                    imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowLeft,
                    contentDescription = "Back",
                    tint = Color.White
                )
            }
            Text("Capture (${store.defaultAspect})", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            if (store.isRecordingVideo) {
                Text(
                    "● REC ${store.formatTimecode(store.captureSeconds.toDouble())}",
                    color = palette.danger,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
        Spacer(Modifier.weight(1f))
        Box(
            modifier = Modifier
                .fillMaxWidth(0.76f)
                .height(340.dp)
                .border(1.dp, Color.White.copy(alpha = 0.22f), RoundedCornerShape(16.dp)),
            contentAlignment = Alignment.Center
        ) {
            Text("Mock Camera Viewfinder", color = Color.White.copy(alpha = 0.55f), fontSize = 13.sp)
        }
        Spacer(Modifier.weight(1f))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("${store.capturedClipCount} clip(s)", color = Color.White, fontSize = 12.5.sp)
            Box(
                modifier = Modifier
                    .size(68.dp)
                    .clip(CircleShape)
                    .background(if (store.isRecordingVideo) palette.danger else Color.White)
                    .clickable {
                        if (store.isRecordingVideo) {
                            store.isRecordingVideo = false
                            store.capturedClipCount++
                            store.captureSeconds = 0
                            store.showToast("Captured clip #${store.capturedClipCount}")
                        } else {
                            store.isRecordingVideo = true
                        }
                    },
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = Modifier
                        .size(if (store.isRecordingVideo) 24.dp else 54.dp)
                        .clip(if (store.isRecordingVideo) RoundedCornerShape(4.dp) else CircleShape)
                        .background(palette.danger)
                )
            }
            Button(
                enabled = store.capturedClipCount > 0,
                onClick = {
                    store.capturedClipCount = 0
                    store.createProject("Camera Take", store.defaultAspect, openPickerAfter = false)
                    store.importMediaAssets(listOf(DummyFixtures.mediaLibrary.first()), false)
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
            ) { Text("Edit", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SettingsScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 98.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(
            "Settings",
            color = palette.textPrimary,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.4).sp,
            modifier = Modifier.padding(bottom = 4.dp)
        )
        SettingToggleRow("Dark Mode", "Switch between dark and light themes", store.darkTheme) { store.toggleTheme(targetDark = it) }
        ThemeTransitionPickerCard(store)
        Surface(
            color = palette.surfaceCard,
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(0.5.dp, hairline),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Launch Splash", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Text("Cinema Frame Splice · AGSL GPU aurora", color = palette.textMuted, fontSize = 11.5.sp)
                }
                Button(
                    onClick = { store.splashReplayTrigger++ },
                    modifier = Modifier.height(34.dp),
                    shape = RoundedCornerShape(8.dp),
                    elevation = ButtonDefaults.buttonElevation(defaultElevation = 0.dp, pressedElevation = 0.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = palette.accentPrimary,
                        contentColor = palette.accentOnPrimary
                    )
                ) {
                    Text("Replay", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
        SettingToggleRow("Haptic Feedback", "Vibrate lightly on snap, split, trim, and drop", store.scenario.hapticsEnabled) {
            store.scenario = store.scenario.copy(hapticsEnabled = it)
        }
        SettingToggleRow("Magnetic Snap", "Snap clips to playhead and adjacent edges", store.scenario.magneticSnapEnabled) {
            store.scenario = store.scenario.copy(magneticSnapEnabled = it)
        }
        SettingToggleRow("Reduce Motion", "Replace spring animations with calm fades", store.scenario.reduceMotion) {
            store.scenario = store.scenario.copy(reduceMotion = it)
        }
        Surface(
            color = palette.surfaceCard,
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(0.5.dp, hairline),
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    onClick = { store.showToast("Long-press Version to open Debug Scenario Menu") },
                    onLongClick = { store.showDebugMenu = true }
                )
        ) {
            Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Clypra Mobile Prototype", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Text("v0.3.0-proto · Native Kotlin/Compose (Long-press for Debug)", color = palette.textMuted, fontSize = 11.5.sp)
                }
                Icon(Icons.Outlined.BugReport, contentDescription = "Debug menu", tint = palette.textMuted, modifier = Modifier.size(20.dp))
            }
        }
    }
}

@Composable
private fun ThemeTransitionPickerCard(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    var buttonCenter by remember { mutableStateOf(Offset.Unspecified) }
    val selected = store.themeTransitionStyle

    Surface(
        color = palette.surfaceCard,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(0.5.dp, hairline),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        "Theme Transition",
                        color = palette.textPrimary,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    val statusLine = if (selected == ThemeTransitionStyle.RANDOM && store.lastPlayedThemeTransition != null) {
                        "Last played: ${store.lastPlayedThemeTransition!!.displayName}"
                    } else {
                        selected.description
                    }
                    Text(
                        statusLine,
                        color = palette.textMuted,
                        fontSize = 11.5.sp,
                        lineHeight = 15.sp
                    )
                }
                Spacer(Modifier.width(8.dp))
                Button(
                    onClick = { store.toggleTheme(origin = buttonCenter) },
                    modifier = Modifier
                        .height(34.dp)
                        .onGloballyPositioned { coords ->
                            val pos = coords.positionInRoot()
                            buttonCenter = Offset(pos.x + coords.size.width / 2f, pos.y + coords.size.height / 2f)
                        },
                    shape = RoundedCornerShape(8.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = palette.accentPrimary,
                        contentColor = palette.accentOnPrimary
                    )
                ) {
                    Text("Test", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }

            // Two crisp 3-chip rows covering Random + all 5 transitions
            val rows = ThemeTransitionStyle.entries.chunked(3)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                rows.forEach { row ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        row.forEach { style ->
                            val active = selected == style
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(
                                    if (active) 1.dp else 0.5.dp,
                                    if (active) palette.accentPrimary else hairline
                                ),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(34.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable {
                                        store.themeTransitionStyle = style
                                        store.toggleTheme(origin = buttonCenter)
                                    }
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Text(
                                        text = style.shortLabel,
                                        color = if (active) palette.accentPrimary else palette.textPrimary.copy(alpha = 0.85f),
                                        fontSize = 11.5.sp,
                                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                                        maxLines = 1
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

@Composable
private fun SettingToggleRow(title: String, subtitle: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val palette = LocalClypraPalette.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    Surface(
        color = palette.surfaceCard,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(0.5.dp, hairline),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                Text(subtitle, color = palette.textMuted, fontSize = 11.5.sp, lineHeight = 15.sp)
            }
            Switch(checked = checked, onCheckedChange = onCheckedChange)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NewProjectModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    var name by remember { mutableStateOf("") }
    var aspect by remember { mutableStateOf(store.defaultAspect) }
    val presets = listOf(
        Triple("9:16", "Reels", ClypraIcons.RatioVertical),
        Triple("16:9", "YouTube", ClypraIcons.RatioWidescreen),
        Triple("1:1", "Square", ClypraIcons.RatioSquare),
        Triple("21:9", "Cinema", ClypraIcons.RatioUltrawide)
    )

    ModalBottomSheet(
        onDismissRequest = { store.showNewProjectSheet = false },
        containerColor = palette.surfaceCard
    ) {
        Column(Modifier.padding(horizontal = 18.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("New Project", color = palette.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                placeholder = { Text("Project name (optional)", fontSize = 13.5.sp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                presets.forEach { (ratio, label, iconRes) ->
                    val sel = aspect == ratio
                    Surface(
                        color = if (sel) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(if (sel) 1.dp else 0.5.dp, if (sel) palette.accentPrimary else palette.borderDefault),
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable { aspect = ratio }
                    ) {
                        Column(
                            Modifier.padding(vertical = 10.dp, horizontal = 6.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Icon(
                                painter = painterResource(iconRes),
                                contentDescription = ratio,
                                tint = if (sel) palette.accentPrimary else palette.textMuted,
                                modifier = Modifier.size(18.dp)
                            )
                            Text(ratio, color = if (sel) palette.accentPrimary else palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            Text(label, color = palette.textMuted, fontSize = 10.sp)
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = { store.createProject(name, aspect, openPickerAfter = false) },
                    modifier = Modifier.weight(1f).height(48.dp),
                    shape = RoundedCornerShape(12.dp)
                ) { Text("Blank Canvas", fontSize = 13.5.sp, fontWeight = FontWeight.Medium) }
                Button(
                    onClick = { store.createProject(name, aspect, openPickerAfter = true) },
                    modifier = Modifier.weight(1f).height(48.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                ) { Text("Pick Media", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProjectActionsSheet(store: PrototypeStore, project: Project) {
    val palette = LocalClypraPalette.current
    ModalBottomSheet(
        onDismissRequest = { store.projectMenuTarget = null },
        containerColor = palette.surfaceCard
    ) {
        Column(Modifier.padding(horizontal = 18.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(project.name, color = palette.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(2.dp))
            ActionSheetRow(ClypraIcons.Video, "Open", palette.textPrimary) {
                store.projectMenuTarget = null
                store.openProject(project.id)
            }
            ActionSheetRow(ClypraIcons.Duplicate, "Duplicate", palette.textPrimary) {
                store.projectMenuTarget = null
                store.duplicateProject(project)
            }
            ActionSheetRow(ClypraIcons.LaunchPhoneTransfer, "Send to Desktop", palette.textPrimary) {
                store.projectMenuTarget = null
                store.activeSheet = EditorSheet.SEND_TO_DESKTOP
            }
            ActionSheetRow(ClypraIcons.Trash, "Delete Project", palette.danger) {
                store.projectMenuTarget = null
                store.deleteProjectConfirmTarget = project
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@Composable
private fun ActionSheetRow(@DrawableRes iconRes: Int, label: String, color: Color, onClick: () -> Unit) {
    val palette = LocalClypraPalette.current
    Surface(
        color = palette.surfaceRaised,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
    ) {
        Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(painter = painterResource(iconRes), contentDescription = null, tint = color, modifier = Modifier.size(19.dp))
            Spacer(Modifier.width(12.dp))
            Text(label, color = color, fontSize = 14.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DebugScenarioModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    ModalBottomSheet(
        onDismissRequest = { store.showDebugMenu = false },
        containerColor = palette.surfaceCard
    ) {
        Column(
            Modifier
                .padding(ClypraSpacing.lg)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)
        ) {
            Text("Debug Scenario Switcher", color = palette.accentPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                OutlinedButton(onClick = { store.loadDebugFixture("empty") }, modifier = Modifier.weight(1f)) { Text("Empty", fontSize = 12.sp) }
                OutlinedButton(onClick = { store.loadDebugFixture("short") }, modifier = Modifier.weight(1f)) { Text("Short", fontSize = 12.sp) }
                OutlinedButton(onClick = { store.loadDebugFixture("long") }, modifier = Modifier.weight(1f)) { Text("Large 5T", fontSize = 12.sp) }
            }
            SettingToggleRow("Force Export Failure", "Simulate render error during export", store.scenario.exportShouldFail) {
                store.scenario = store.scenario.copy(exportShouldFail = it)
            }
            SettingToggleRow("Permissions Granted", "Turn off to test Permission Denied states", store.scenario.permissionsGranted) {
                store.scenario = store.scenario.copy(permissionsGranted = it)
            }
            SettingToggleRow("Limited Photo Access", "Show limited-access banner in picker", store.scenario.limitedPhotoAccess) {
                store.scenario = store.scenario.copy(limitedPhotoAccess = it)
            }
            SettingToggleRow("Online / Wi-Fi Connected", "Turn off to test Offline states", store.scenario.isOnline) {
                store.scenario = store.scenario.copy(isOnline = it)
            }
            SettingToggleRow("Low Battery (11%)", "Show battery advisory in Export Settings", store.scenario.lowBattery) {
                store.scenario = store.scenario.copy(lowBattery = it)
            }
            SettingToggleRow("Slow Loading (Skeleton)", "Trigger 1.2s skeleton loading shimmer", store.scenario.slowLoad) {
                store.scenario = store.scenario.copy(slowLoad = it)
            }
            SettingToggleRow("Frame-Time HUD (FPS / ms)", "Measure real-time render smoothness", store.scenario.showFrameHud) {
                store.scenario = store.scenario.copy(showFrameHud = it)
            }
            Spacer(Modifier.height(ClypraSpacing.lg))
        }
    }
}
