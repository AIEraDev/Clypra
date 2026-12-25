package com.clypra.mobile.prototype.ui.sheets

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
import com.clypra.mobile.prototype.ui.projects.ProjectsListScreen
import com.clypra.mobile.prototype.ui.settings.SettingsScreen
import com.clypra.mobile.prototype.ui.templates.TemplatesHubScreen

private data class IntentBentoPreset(
    val ratio: String,
    val title: String,
    val resolution: String,
    val accent: Color,
    val boxW: Int,
    val boxH: Int
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun NewProjectModalSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val tileBg = if (isDark) palette.surfaceRaised else Color(0xFFF3F6FA)
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)

    val intents = listOf(
        IntentBentoPreset("9:16", "Reel / Short", "1080×1920", palette.accentPrimary, 16, 26),
        IntentBentoPreset("16:9", "YouTube", "1920×1080", Color(0xFF34D399), 28, 16),
        IntentBentoPreset("1:1", "Square", "1080×1080", Color(0xFFF59E0B), 21, 21),
        IntentBentoPreset("21:9", "Cinema", "2520×1080", Color(0xFFA78BFA), 32, 14)
    )

    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = { store.showNewProjectSheet = false },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        dragHandle = {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 10.dp, bottom = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = Modifier
                        .size(width = 36.dp, height = 4.dp)
                        .clip(CircleShape)
                        .background(palette.textMuted.copy(alpha = 0.35f))
                )
            }
        }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .height(370.dp)
                .padding(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        "Start creating",
                        color = palette.textPrimary,
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.4).sp
                    )
                    Text(
                        "${store.defaultFps} fps · pick a format to import media",
                        color = palette.textMuted,
                        fontSize = 12.sp
                    )
                }
                Box(
                    modifier = Modifier
                        .size(34.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.showNewProjectSheet = false },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.Close),
                        contentDescription = "Close",
                        tint = palette.textPrimary,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }

            // 2x2 Intent Bento Grid (1-tap create + open real media picker)
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                intents.chunked(2).forEach { pair ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        pair.forEach { preset ->
                            val isDefault = store.defaultAspect == preset.ratio
                            Surface(
                                color = tileBg,
                                shape = RoundedCornerShape(14.dp),
                                border = if (isDefault) BorderStroke(1.25.dp, preset.accent.copy(alpha = 0.7f)) else null,
                                modifier = Modifier
                                    .weight(1f)
                                    .height(106.dp)
                                    .clip(RoundedCornerShape(14.dp))
                                    .clickable {
                                        store.createProject("", preset.ratio, openPickerAfter = true)
                                    }
                            ) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .padding(14.dp),
                                    verticalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .size(width = preset.boxW.dp, height = preset.boxH.dp)
                                                .clip(RoundedCornerShape(4.dp))
                                                .background(preset.accent.copy(alpha = 0.18f))
                                                .border(1.75.dp, preset.accent, RoundedCornerShape(4.dp))
                                        )
                                        Text(
                                            preset.ratio,
                                            color = if (isDefault) preset.accent else palette.textMuted,
                                            style = TextStyle(
                                                fontFamily = FontFamily.Monospace,
                                                fontSize = 11.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                fontFeatureSettings = "tnum"
                                            )
                                        )
                                    }
                                    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                        Text(
                                            preset.title,
                                            color = palette.textPrimary,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.Bold
                                        )
                                        Text(
                                            preset.resolution,
                                            color = palette.textMuted,
                                            style = TextStyle(
                                                fontFamily = FontFamily.Monospace,
                                                fontSize = 10.5.sp,
                                                fontFeatureSettings = "tnum"
                                            )
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Secondary calm blank-canvas action
            Surface(
                color = tileBg,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .clickable {
                        store.createProject("", store.defaultAspect, openPickerAfter = false)
                    }
            ) {
                Row(
                    modifier = Modifier.fillMaxSize(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.LaunchPlus),
                        contentDescription = null,
                        tint = palette.textPrimary,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(7.dp))
                    Text(
                        "Blank Canvas · ${store.defaultAspect} · ${store.defaultFps} fps",
                        color = palette.textPrimary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            Spacer(Modifier.weight(1f))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ProjectActionsSheet(store: PrototypeStore, project: Project) {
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


@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DebugScenarioModalSheet(store: PrototypeStore) {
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
