package com.clypra.mobile.prototype.ui.capture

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
import com.clypra.mobile.prototype.ui.templates.TemplatesHubScreen

@Composable
internal fun CaptureScreen(store: PrototypeStore) {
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
