package com.clypra.mobile.prototype.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AutoAwesomeMosaic
import androidx.compose.material.icons.outlined.BugReport
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.ClosedCaption
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.FileCopy
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.R
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.HomeTab
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.ClypraSpacing
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import kotlinx.coroutines.delay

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
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
        val isTablet = maxWidth >= 840.dp
        val isMedium = maxWidth >= 600.dp
        val hairline = if (palette.isDark) Color.White.copy(alpha = 0.06f) else palette.borderDefault

        if (isTablet) {
            Row(Modifier.fillMaxSize()) {
                NavigationRail(containerColor = palette.surfaceCard) {
                    Spacer(Modifier.height(ClypraSpacing.lg))
                    HomeTab.entries.forEach { tab ->
                        NavigationRailItem(
                            selected = store.homeTab == tab,
                            onClick = { store.homeTab = tab },
                            colors = NavigationRailItemDefaults.colors(
                                selectedIconColor = palette.accentPrimary,
                                selectedTextColor = palette.accentPrimary,
                                indicatorColor = palette.accentPrimary.copy(alpha = 0.14f),
                                unselectedIconColor = palette.textMuted,
                                unselectedTextColor = palette.textMuted
                            ),
                            icon = { Icon(tabIcon(tab), contentDescription = tabLabel(tab), modifier = Modifier.size(22.dp)) },
                            label = { Text(tabLabel(tab), fontSize = 11.sp, fontWeight = FontWeight.Medium) }
                        )
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight()) {
                    HomeTabContent(store, columns = 3)
                }
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    HomeTabContent(store, columns = if (isMedium) 2 else 1)
                }
                HorizontalDivider(thickness = 0.5.dp, color = hairline)
                NavigationBar(
                    containerColor = palette.surfaceCard,
                    tonalElevation = 0.dp
                ) {
                    HomeTab.entries.forEach { tab ->
                        NavigationBarItem(
                            selected = store.homeTab == tab,
                            onClick = { store.homeTab = tab },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = palette.accentPrimary,
                                selectedTextColor = palette.accentPrimary,
                                indicatorColor = palette.accentPrimary.copy(alpha = 0.14f),
                                unselectedIconColor = palette.textMuted,
                                unselectedTextColor = palette.textMuted
                            ),
                            icon = { Icon(tabIcon(tab), contentDescription = tabLabel(tab), modifier = Modifier.size(22.dp)) },
                            label = { Text(tabLabel(tab), fontSize = 11.sp, fontWeight = FontWeight.Medium) }
                        )
                    }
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
                title = { Text("Delete project?") },
                text = { Text("\"${target.name}\" and its timeline edits will be permanently removed.") },
                confirmButton = {
                    Button(
                        onClick = { store.deleteProject(target) },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = palette.onDanger)
                    ) { Text("Delete") }
                },
                dismissButton = {
                    TextButton(onClick = { store.deleteProjectConfirmTarget = null }) { Text("Cancel") }
                }
            )
        }
        if (store.activeSheet == EditorSheet.SEND_TO_DESKTOP) {
            SendToDesktopModalSheet(store)
        }
        if (store.showDebugMenu) {
            DebugScenarioModalSheet(store)
        }
    }
}

private fun tabIcon(tab: HomeTab) = when (tab) {
    HomeTab.PROJECTS -> Icons.Outlined.Movie
    HomeTab.CAPTURE -> Icons.Outlined.Videocam
    HomeTab.SETTINGS -> Icons.Outlined.Settings
}

private fun tabLabel(tab: HomeTab) = when (tab) {
    HomeTab.PROJECTS -> "Projects"
    HomeTab.CAPTURE -> "Capture"
    HomeTab.SETTINGS -> "Settings"
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HomeTabContent(store: PrototypeStore, columns: Int) {
    when (store.homeTab) {
        HomeTab.PROJECTS -> ProjectsHubScreen(store, columns)
        HomeTab.CAPTURE -> CaptureScreen(store)
        HomeTab.SETTINGS -> SettingsScreen(store)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ProjectsHubScreen(store: PrototypeStore, columns: Int) {
    val palette = LocalClypraPalette.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.06f) else palette.borderDefault
    var showSearch by remember { mutableStateOf(false) }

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

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp)
    ) {
        // Brand Header (52dp, long-press logo opens hidden Debug Menu)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .combinedClickable(
                        onClick = {},
                        onLongClick = { store.showDebugMenu = true }
                    )
                    .padding(vertical = 4.dp, horizontal = 2.dp)
            ) {
                Image(
                    painter = painterResource(R.drawable.clypra_logo),
                    contentDescription = "Clypra logo",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(26.dp)
                        .clip(RoundedCornerShape(7.dp))
                )
                Spacer(Modifier.width(9.dp))
                Text(
                    "Clypra",
                    color = palette.textPrimary,
                    fontSize = 18.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.3).sp
                )
            }
            Spacer(Modifier.weight(1f))
            val iconTint = palette.textPrimary.copy(alpha = 0.88f)
            IconButton(
                onClick = { showSearch = !showSearch },
                modifier = Modifier.size(40.dp)
            ) {
                Icon(Icons.Outlined.Search, contentDescription = "Search projects", tint = iconTint, modifier = Modifier.size(20.dp))
            }
            IconButton(
                onClick = { store.activeSheet = EditorSheet.SEND_TO_DESKTOP },
                modifier = Modifier.size(40.dp)
            ) {
                Icon(Icons.Outlined.Devices, contentDescription = "Send to Desktop", tint = iconTint, modifier = Modifier.size(20.dp))
            }
            IconButton(
                onClick = { store.darkTheme = !store.darkTheme },
                modifier = Modifier.size(40.dp)
            ) {
                Icon(
                    if (store.darkTheme) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
                    contentDescription = "Toggle theme",
                    tint = iconTint,
                    modifier = Modifier.size(20.dp)
                )
            }
        }

        if (showSearch) {
            OutlinedTextField(
                value = store.searchQuery,
                onValueChange = { store.searchQuery = it },
                placeholder = { Text("Search recent projects", fontSize = 13.5.sp, color = palette.textMuted) },
                singleLine = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 8.dp)
            )
        }

        Spacer(Modifier.height(10.dp))

        // Primary Hero CTAs: solid cyan primary + borderless tonal secondary
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Button(
                onClick = { store.showNewProjectSheet = true },
                modifier = Modifier
                    .weight(1.15f)
                    .height(50.dp),
                shape = RoundedCornerShape(12.dp),
                elevation = ButtonDefaults.buttonElevation(defaultElevation = 0.dp, pressedElevation = 0.dp),
                contentPadding = PaddingValues(horizontal = 14.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = palette.accentPrimary,
                    contentColor = palette.accentOnPrimary
                )
            ) {
                Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(
                    "New Project",
                    fontSize = 14.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1
                )
            }
            Button(
                onClick = { store.createProject("Imported Edit", store.defaultAspect, openPickerAfter = true) },
                modifier = Modifier
                    .weight(1f)
                    .height(50.dp),
                shape = RoundedCornerShape(12.dp),
                elevation = ButtonDefaults.buttonElevation(defaultElevation = 0.dp, pressedElevation = 0.dp),
                contentPadding = PaddingValues(horizontal = 12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = palette.surfaceRaised,
                    contentColor = palette.textPrimary
                )
            ) {
                Icon(Icons.Outlined.FolderOpen, contentDescription = null, tint = palette.textPrimary, modifier = Modifier.size(17.dp))
                Spacer(Modifier.width(6.dp))
                Text(
                    "Import",
                    fontSize = 14.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1
                )
            }
        }

        Spacer(Modifier.height(14.dp))

        // Quick Tools Strip (Option A)
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            QuickToolTile(
                icon = Icons.Outlined.Videocam,
                label = "Camera",
                hairline = hairline,
                modifier = Modifier.weight(1f),
                onClick = { store.homeTab = HomeTab.CAPTURE }
            )
            QuickToolTile(
                icon = Icons.Outlined.AutoAwesomeMosaic,
                label = "Templates",
                hairline = hairline,
                modifier = Modifier.weight(1f),
                onClick = { openOrCreateForTool(EditorSheet.CATALOG, CatalogKind.TEXT_TEMPLATE) }
            )
            QuickToolTile(
                icon = Icons.Outlined.ClosedCaption,
                label = "Captions",
                hairline = hairline,
                modifier = Modifier.weight(1f),
                onClick = { openOrCreateForTool(EditorSheet.CAPTIONS, null) }
            )
            QuickToolTile(
                icon = Icons.Outlined.Devices,
                label = "To Desktop",
                hairline = hairline,
                modifier = Modifier.weight(1f),
                onClick = { store.activeSheet = EditorSheet.SEND_TO_DESKTOP }
            )
        }

        // Crash recovery banner if any project has an unsaved crash draft
        val crashDraft = store.projects.firstOrNull { it.hasCrashDraft }
        if (crashDraft != null && !store.crashDraftDismissed) {
            Spacer(Modifier.height(14.dp))
            Surface(
                color = palette.surfaceRaised,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(0.5.dp, palette.accentPrimary.copy(alpha = 0.45f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        Text(
                            "Resume autosaved draft?",
                            color = palette.textPrimary,
                            fontSize = 13.sp,
                            lineHeight = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            "${crashDraft.name} · ${crashDraft.updatedAtLabel}",
                            color = palette.textMuted,
                            fontSize = 11.5.sp,
                            lineHeight = 15.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(Modifier.width(8.dp))
                    TextButton(
                        onClick = { store.crashDraftDismissed = true },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        modifier = Modifier.height(34.dp)
                    ) {
                        Text("Dismiss", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textMuted)
                    }
                    Spacer(Modifier.width(4.dp))
                    Button(
                        onClick = {
                            store.crashDraftDismissed = true
                            store.openProject(crashDraft.id)
                        },
                        modifier = Modifier.height(34.dp),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accentPrimary,
                            contentColor = palette.accentOnPrimary
                        )
                    ) {
                        Text("Resume", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        val filtered = store.projects.filter {
            store.searchQuery.isBlank() || it.name.contains(store.searchQuery, ignoreCase = true)
        }

        Spacer(Modifier.height(20.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                "Recent Projects",
                color = palette.textPrimary,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = (-0.15).sp
            )
            Text(
                if (filtered.size == 1) "1 draft" else "${filtered.size} drafts",
                color = palette.textMuted,
                fontSize = 11.5.sp,
                lineHeight = 15.sp,
                fontWeight = FontWeight.Medium
            )
        }
        Spacer(Modifier.height(10.dp))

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
                    Icon(Icons.Outlined.Movie, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(32.dp))
                    Spacer(Modifier.height(8.dp))
                    Text("Start your first edit", color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Create a blank timeline or import clips from your phone.",
                        color = palette.textMuted,
                        fontSize = 12.5.sp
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
                contentPadding = PaddingValues(bottom = 20.dp)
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

@Composable
private fun QuickToolTile(
    icon: ImageVector,
    label: String,
    hairline: Color,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Surface(
            color = palette.surfaceCard,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(0.5.dp, hairline),
            modifier = Modifier
                .fillMaxWidth()
                .height(46.dp)
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = icon,
                    contentDescription = label,
                    tint = palette.textPrimary.copy(alpha = 0.88f),
                    modifier = Modifier.size(20.dp)
                )
            }
        }
        Text(
            text = label,
            color = palette.textMuted,
            fontSize = 11.sp,
            lineHeight = 14.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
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
    val thumbColor = project.clips.firstOrNull()?.let { Color(it.colorSeedHex) } ?: palette.surfaceRaised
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
                    .background(thumbColor)
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(Color.Transparent, Color.Black.copy(alpha = 0.38f))
                            )
                        )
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
                        fontFamily = FontFamily.Monospace,
                        fontSize = 9.5.sp,
                        lineHeight = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum")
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
                    imageVector = Icons.Outlined.MoreVert,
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
        Box(Modifier.fillMaxSize().padding(ClypraSpacing.xl), contentAlignment = Alignment.Center) {
            Surface(
                color = palette.surfaceCard,
                shape = RoundedCornerShape(ClypraRadius.lg),
                border = BorderStroke(1.dp, palette.borderDefault)
            ) {
                Column(Modifier.padding(ClypraSpacing.xl), horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Outlined.CameraAlt, contentDescription = null, tint = palette.warning, modifier = Modifier.size(40.dp))
                    Spacer(Modifier.height(ClypraSpacing.md))
                    Text("Camera & Microphone Needed", color = palette.textPrimary, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(ClypraSpacing.xs))
                    Text("Allow camera access to record clips directly into your timeline.", color = palette.textMuted)
                    Spacer(Modifier.height(ClypraSpacing.lg))
                    Button(
                        onClick = {
                            store.scenario = store.scenario.copy(permissionsGranted = true)
                            store.showToast("Camera & Microphone permission granted")
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                    ) { Text("Allow Access") }
                    TextButton(onClick = { store.homeTab = HomeTab.PROJECTS }) { Text("Import Existing Video") }
                }
            }
        }
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgPreview)
            .padding(ClypraSpacing.lg),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("In-App Capture (${store.defaultAspect})", color = Color.White, fontWeight = FontWeight.SemiBold)
            if (store.isRecordingVideo) {
                Text("● REC ${store.formatTimecode(store.captureSeconds.toDouble())}", color = palette.danger, fontWeight = FontWeight.Bold)
            }
        }
        Spacer(Modifier.weight(1f))
        Box(
            modifier = Modifier
                .fillMaxWidth(0.72f)
                .height(320.dp)
                .border(1.dp, Color.White.copy(alpha = 0.25f), RoundedCornerShape(ClypraRadius.md)),
            contentAlignment = Alignment.Center
        ) {
            Text("Mock Camera Viewfinder", color = Color.White.copy(alpha = 0.6f))
        }
        Spacer(Modifier.weight(1f))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("${store.capturedClipCount} clip(s)", color = Color.White)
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
                    store.importMediaAssets(listOf(com.clypra.mobile.prototype.model.DummyFixtures.mediaLibrary.first()), false)
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
            ) { Text("Edit") }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SettingsScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(ClypraSpacing.lg),
        verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)
    ) {
        Text("Settings", color = palette.textPrimary, fontWeight = FontWeight.Bold)
        SettingToggleRow("Dark Mode", "Switch between dark and light themes", store.darkTheme) { store.darkTheme = it }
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
            shape = RoundedCornerShape(ClypraRadius.md),
            border = BorderStroke(1.dp, palette.borderDefault),
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    onClick = { store.showToast("Long-press Version to open Debug Scenario Menu") },
                    onLongClick = { store.showDebugMenu = true }
                )
        ) {
            Row(Modifier.padding(ClypraSpacing.lg), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Clypra Mobile Prototype", color = palette.textPrimary, fontWeight = FontWeight.SemiBold)
                    Text("v0.2.0-proto · Native Kotlin/Compose (Long-press for Debug)", color = palette.textMuted)
                }
                Icon(Icons.Outlined.BugReport, contentDescription = "Debug menu", tint = palette.textMuted)
            }
        }
    }
}

@Composable
private fun SettingToggleRow(title: String, subtitle: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val palette = LocalClypraPalette.current
    Surface(
        color = palette.surfaceCard,
        shape = RoundedCornerShape(ClypraRadius.md),
        border = BorderStroke(1.dp, palette.borderDefault),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.padding(horizontal = ClypraSpacing.lg, vertical = ClypraSpacing.md),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, color = palette.textPrimary, fontWeight = FontWeight.SemiBold)
                Text(subtitle, color = palette.textMuted)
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
    val presets = listOf("9:16" to "Reels", "16:9" to "YouTube", "1:1" to "Square", "21:9" to "Cinema")

    ModalBottomSheet(
        onDismissRequest = { store.showNewProjectSheet = false },
        containerColor = palette.surfaceCard
    ) {
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.md)) {
            Text("New Project", color = palette.textPrimary, fontWeight = FontWeight.Bold)
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                placeholder = { Text("Project name (optional)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
                presets.forEach { (ratio, label) ->
                    val sel = aspect == ratio
                    Surface(
                        color = if (sel) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                        shape = RoundedCornerShape(ClypraRadius.sm),
                        border = BorderStroke(1.dp, if (sel) palette.accentPrimary else palette.borderDefault),
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(ClypraRadius.sm))
                            .clickable { aspect = ratio }
                    ) {
                        Column(Modifier.padding(ClypraSpacing.sm), horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(ratio, color = if (sel) palette.accentPrimary else palette.textPrimary, fontWeight = FontWeight.Bold)
                            Text(label, color = palette.textMuted)
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
                OutlinedButton(
                    onClick = { store.createProject(name, aspect, openPickerAfter = false) },
                    modifier = Modifier.weight(1f).height(48.dp)
                ) { Text("Blank Canvas") }
                Button(
                    onClick = { store.createProject(name, aspect, openPickerAfter = true) },
                    modifier = Modifier.weight(1f).height(48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                ) { Text("Pick Media") }
            }
            Spacer(Modifier.height(ClypraSpacing.md))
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
        Column(Modifier.padding(ClypraSpacing.lg), verticalArrangement = Arrangement.spacedBy(ClypraSpacing.sm)) {
            Text(project.name, color = palette.textPrimary, fontWeight = FontWeight.Bold)
            ActionSheetRow(Icons.Outlined.Movie, "Open", palette.textPrimary) {
                store.projectMenuTarget = null
                store.openProject(project.id)
            }
            ActionSheetRow(Icons.Outlined.FileCopy, "Duplicate", palette.textPrimary) {
                store.projectMenuTarget = null
                store.duplicateProject(project)
            }
            ActionSheetRow(Icons.Outlined.Devices, "Send to Desktop", palette.textPrimary) {
                store.projectMenuTarget = null
                store.activeSheet = EditorSheet.SEND_TO_DESKTOP
            }
            ActionSheetRow(Icons.Outlined.Delete, "Delete Project", palette.danger) {
                store.projectMenuTarget = null
                store.deleteProjectConfirmTarget = project
            }
            Spacer(Modifier.height(ClypraSpacing.md))
        }
    }
}

@Composable
private fun ActionSheetRow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, color: Color, onClick: () -> Unit) {
    val palette = LocalClypraPalette.current
    Surface(
        color = palette.surfaceRaised,
        shape = RoundedCornerShape(ClypraRadius.sm),
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(ClypraRadius.sm))
            .clickable(onClick = onClick)
    ) {
        Row(Modifier.padding(horizontal = ClypraSpacing.md), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = color)
            Spacer(Modifier.width(ClypraSpacing.md))
            Text(label, color = color, fontWeight = FontWeight.Medium)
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
            Text("Debug Scenario Switcher", color = palette.accentPrimary, fontWeight = FontWeight.Bold)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(ClypraSpacing.xs)) {
                OutlinedButton(onClick = { store.loadDebugFixture("empty") }, modifier = Modifier.weight(1f)) { Text("Empty") }
                OutlinedButton(onClick = { store.loadDebugFixture("short") }, modifier = Modifier.weight(1f)) { Text("Short") }
                OutlinedButton(onClick = { store.loadDebugFixture("long") }, modifier = Modifier.weight(1f)) { Text("Large 5T") }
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
