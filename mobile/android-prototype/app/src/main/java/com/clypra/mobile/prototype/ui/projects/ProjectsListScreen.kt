package com.clypra.mobile.prototype.ui.projects

import com.clypra.mobile.prototype.ui.components.ProjectPosterImage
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



import com.clypra.mobile.prototype.logic.ProjectFilter
import com.clypra.mobile.prototype.logic.computeProjectStats
import com.clypra.mobile.prototype.logic.computeStorageMetrics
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
import com.clypra.mobile.prototype.ui.settings.SettingsScreen
import com.clypra.mobile.prototype.ui.sheets.DebugScenarioModalSheet
import com.clypra.mobile.prototype.ui.sheets.NewProjectModalSheet
import com.clypra.mobile.prototype.ui.sheets.ProjectActionsSheet
import com.clypra.mobile.prototype.ui.templates.TemplatesHubScreen

/**
 * Flagship Projects Library — Grid/List toggle, sort order, filter pills,
 * summary metrics bar, Spotlight search, and borderless 12dp cards.
 */
@Composable
internal fun ProjectsListScreen(store: PrototypeStore, columns: Int) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    var isGridView by remember { mutableStateOf(false) }
    var sortByName by remember { mutableStateOf(false) }
    var activeFilter by remember { mutableStateOf(ProjectFilter.ALL) }
    var projSearchCenter by remember { mutableStateOf(Offset.Unspecified) }

    val filtered = remember(store.projects, store.searchQuery, activeFilter, sortByName) {
        filterAndSortProjects(store.projects, store.searchQuery, activeFilter, sortByName)
    }
    val stats = remember(store.projects) { computeProjectStats(store.projects) }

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
                "Projects",
                color = palette.textPrimary,
                fontSize = 22.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.5).sp
            )
            Spacer(Modifier.weight(1f))
            val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.05f)
            val hasAnyProjects = store.projects.isNotEmpty()
            if (hasAnyProjects) {
                Box(
                    modifier = Modifier.onGloballyPositioned { coords ->
                        val pos = coords.positionInRoot()
                        projSearchCenter = Offset(pos.x + coords.size.width / 2f, pos.y + coords.size.height / 2f)
                    }
                ) {
                    HeaderCircleButton(
                        iconRes = ClypraIcons.Search,
                        contentDescription = "Search projects, effects, commands",
                        bg = glassBg,
                        tint = palette.textPrimary,
                        onClick = { store.openSpotlight(projSearchCenter) }
                    )
                }
                Spacer(Modifier.width(7.dp))
                HeaderCircleButton(
                    iconRes = if (isGridView) ClypraIcons.ViewList else ClypraIcons.ViewGrid,
                    contentDescription = if (isGridView) "Switch to list view" else "Switch to grid view",
                    bg = glassBg,
                    tint = palette.textPrimary,
                    onClick = { isGridView = !isGridView }
                )
                Spacer(Modifier.width(7.dp))
            }
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(palette.accentPrimary)
                    .clickable { store.showNewProjectSheet = true },
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(ClypraIcons.LaunchPlus),
                    contentDescription = "New project",
                    tint = palette.accentOnPrimary,
                    modifier = Modifier.size(18.dp)
                )
            }
        }

        if (store.projects.isNotEmpty()) {
            // Summary metrics micro-bar
            val summaryParts = formatProjectSummaryLine(stats, store.formatTimecode(stats.totalDurationSec))
            Text(
                summaryParts,
                color = palette.textMuted,
                fontSize = 11.5.sp,
                modifier = Modifier.padding(bottom = 10.dp)
            )

            // Filter pills + sort toggle
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                ProjectFilter.entries.forEach { f ->
                    val active = activeFilter == f
                    Surface(
                        color = if (active) palette.textPrimary else palette.surfaceRaised,
                        shape = RoundedCornerShape(ClypraRadius.pill),
                        modifier = Modifier
                            .height(32.dp)
                            .clip(RoundedCornerShape(ClypraRadius.pill))
                            .clickable { activeFilter = f }
                    ) {
                        Box(Modifier.padding(horizontal = 13.dp), contentAlignment = Alignment.Center) {
                            Text(
                                f.label,
                                color = if (active) palette.bgCanvas else palette.textMuted,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                            )
                        }
                    }
                }
                Spacer(Modifier.width(2.dp))
                Surface(
                    color = palette.surfaceRaised,
                    shape = RoundedCornerShape(ClypraRadius.pill),
                    modifier = Modifier
                        .height(32.dp)
                        .clip(RoundedCornerShape(ClypraRadius.pill))
                        .clickable { sortByName = !sortByName }
                ) {
                    Box(Modifier.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                        Text(
                            if (sortByName) "A–Z" else "Recent",
                            color = palette.accentPrimary,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
        }

        if (store.isHomeLoading) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                repeat(3) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(72.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(palette.surfaceRaised)
                    )
                }
            }
        } else if (filtered.isEmpty()) {
            val isDark = palette.isDark
            val controlBg = if (isDark) Color.White.copy(alpha = 0.06f) else Color(0xFFF1F5F9)
            val hairlineStrong = if (isDark) Color.White.copy(alpha = 0.09f) else palette.borderDefault
            val isTrulyEmpty = store.projects.isEmpty()

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(bottom = if (isTrulyEmpty) 96.dp else 0.dp),
                contentAlignment = if (isTrulyEmpty) Alignment.Center else Alignment.TopCenter
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Surface(
                        color = if (isDark) Color.White.copy(alpha = 0.04f) else Color.White,
                        shape = RoundedCornerShape(20.dp),
                        border = BorderStroke(0.5.dp, hairlineStrong),
                        modifier = Modifier.fillMaxWidth().padding(top = if (isTrulyEmpty) 0.dp else 12.dp)
                    ) {
                        Column(
                            modifier = Modifier.padding(
                                horizontal = 24.dp,
                                vertical = if (isTrulyEmpty) 32.dp else 28.dp
                            ),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            val iconBoxSize = if (isTrulyEmpty) 64.dp else 56.dp
                            val iconRadius = if (isTrulyEmpty) 18.dp else 16.dp
                            Box(
                                modifier = Modifier
                                    .size(iconBoxSize)
                                    .clip(RoundedCornerShape(iconRadius))
                                    .background(palette.accentPrimary.copy(alpha = 0.12f))
                                    .border(1.dp, palette.accentPrimary.copy(alpha = 0.22f), RoundedCornerShape(iconRadius)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    painter = painterResource(ClypraIcons.Folder),
                                    contentDescription = null,
                                    tint = palette.accentPrimary,
                                    modifier = Modifier.size(if (isTrulyEmpty) 28.dp else 24.dp)
                                )
                            }
                            Spacer(Modifier.height(if (isTrulyEmpty) 20.dp else 16.dp))
                            Text(
                                if (isTrulyEmpty) "No projects yet" else "No matching projects",
                                color = palette.textPrimary,
                                fontSize = if (isTrulyEmpty) 18.sp else 16.5.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = (-0.25).sp
                            )
                            Spacer(Modifier.height(8.dp))
                            Text(
                                if (isTrulyEmpty) "Start with a blank timeline or import videos and photos from your device."
                                else "Try another filter or show all drafts.",
                                color = palette.textMuted,
                                fontSize = 13.sp,
                                lineHeight = 19.sp,
                                textAlign = TextAlign.Center
                            )
                            Spacer(Modifier.height(if (isTrulyEmpty) 24.dp else 20.dp))
                            if (isTrulyEmpty) {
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
                                            .clickable { store.showNewProjectSheet = true },
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Icon(
                                                painter = painterResource(ClypraIcons.LaunchPlus),
                                                contentDescription = null,
                                                tint = palette.accentOnPrimary,
                                                modifier = Modifier.size(15.dp)
                                            )
                                            Text(
                                                "New project",
                                                color = palette.accentOnPrimary,
                                                fontSize = 13.5.sp,
                                                fontWeight = FontWeight.Bold
                                            )
                                        }
                                    }
                                    Box(
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(44.dp)
                                            .clip(RoundedCornerShape(12.dp))
                                            .background(controlBg)
                                            .border(0.5.dp, hairlineStrong, RoundedCornerShape(12.dp))
                                            .clickable {
                                                store.createProject("Imported Edit", store.defaultAspect, openPickerAfter = true)
                                            },
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Icon(
                                                painter = painterResource(ClypraIcons.LaunchImportMedia),
                                                contentDescription = null,
                                                tint = palette.accentPrimary,
                                                modifier = Modifier.size(15.dp)
                                            )
                                            Text(
                                                "Import",
                                                color = palette.textPrimary,
                                                fontSize = 13.5.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                    }
                                }
                            } else {
                                Box(
                                    modifier = Modifier
                                        .height(44.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(palette.accentPrimary)
                                        .clickable { activeFilter = ProjectFilter.ALL }
                                        .padding(horizontal = 20.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        "Show all",
                                        color = palette.accentOnPrimary,
                                        fontSize = 13.5.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                        }
                    }
                    if (isTrulyEmpty) {
                        Spacer(Modifier.height(16.dp))
                        Text(
                            "Saved locally · Up to 4K export · Auto-saved",
                            color = palette.textMuted.copy(alpha = 0.75f),
                            fontSize = 11.5.sp
                        )
                    }
                }
            }
        } else if (isGridView) {
            LazyVerticalGrid(
                columns = GridCells.Fixed(maxOf(2, columns)),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 104.dp)
            ) {
                items(filtered, key = { it.id }) { proj ->
                    ProjectGridCard(
                        store = store,
                        project = proj,
                        durationLabel = store.formatTimecode(proj.totalDurationSec),
                        onClick = { store.openProject(proj.id) },
                        onMoreClick = { store.projectMenuTarget = proj }
                    )
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(columns),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(bottom = 104.dp)
            ) {
                items(filtered, key = { it.id }) { proj ->
                    ProjectCard(
                        store = store,
                        project = proj,
                        durationLabel = store.formatTimecode(proj.totalDurationSec),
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
private fun ProjectGridCard(
    store: PrototypeStore,
    project: Project,
    durationLabel: String,
    onClick: () -> Unit,
    onMoreClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val tracksLabel = if (project.tracks.size == 1) "1 track" else "${project.tracks.size} tracks"

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onMoreClick)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(98.dp)
                .clip(RoundedCornerShape(10.dp))
        ) {
            ProjectPosterImage(
                store = store,
                project = project,
                modifier = Modifier.fillMaxSize()
            )
            if (project.missingAssetCount > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .background(Color.Black.copy(alpha = 0.65f), RoundedCornerShape(5.dp))
                        .padding(4.dp)
                ) {
                    Icon(Icons.Outlined.WarningAmber, contentDescription = "Missing media", tint = palette.warning, modifier = Modifier.size(12.dp))
                }
            }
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
                    style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum")
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Row(modifier = Modifier.fillMaxWidth().padding(start = 2.dp), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(project.name, color = palette.textPrimary, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${project.aspectRatio} · $tracksLabel · ${project.displayUpdatedAt(store.nowEpochMs)}", color = palette.textMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Box(modifier = Modifier.size(26.dp).clip(CircleShape).clickable(onClick = onMoreClick), contentAlignment = Alignment.Center) {
                Icon(painter = painterResource(ClypraIcons.More), contentDescription = "Options", tint = palette.textMuted, modifier = Modifier.size(15.dp))
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ProjectCard(
    store: PrototypeStore,
    project: Project,
    durationLabel: String,
    onClick: () -> Unit,
    onLongClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val tracksLabel = if (project.tracks.size == 1) "1 track" else "${project.tracks.size} tracks"
    val missingLabel = if (project.missingAssetCount == 1) "1 missing clip" else "${project.missingAssetCount} missing clips"

    Surface(
        color = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(12.dp),
        shadowElevation = if (isDark) 0.dp else 1.dp,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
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
            ) {
                ProjectPosterImage(
                    store = store,
                    project = project,
                    modifier = Modifier.fillMaxSize(),
                    showPlayFallback = false
                )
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
                    text = "${project.aspectRatio} · $tracksLabel · ${project.displayUpdatedAt(store.nowEpochMs)}",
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
