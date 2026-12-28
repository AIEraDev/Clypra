package com.clypra.mobile.prototype.ui.home

import android.app.Activity
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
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
import androidx.compose.ui.zIndex
import com.clypra.mobile.prototype.R
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.DummyFixtures
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.platform.AppUpdateManager
import com.clypra.mobile.prototype.platform.MobileUpdateStatus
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
import com.clypra.mobile.prototype.ui.components.PRIMARY_NAV_TABS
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

@Composable
fun HomeShell(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    var lastBackPressMs by remember { mutableStateOf(0L) }

    BackHandler(enabled = store.activeProjectId == null) {
        when {
            store.showSpotlightSearch -> store.showSpotlightSearch = false
            store.deleteProjectConfirmTarget != null -> store.deleteProjectConfirmTarget = null
            store.projectMenuTarget != null -> store.projectMenuTarget = null
            store.showNewProjectSheet -> store.showNewProjectSheet = false
            store.activeSheet == EditorSheet.SEND_TO_DESKTOP -> store.activeSheet = EditorSheet.NONE
            store.showDebugMenu -> store.showDebugMenu = false
            store.homeTab == HomeTab.CAPTURE -> {
                if (store.scenario.hapticsEnabled) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                store.returnFromCapture()
            }
            store.homeTab != HomeTab.EDIT -> {
                if (store.scenario.hapticsEnabled) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                store.navigateToHomeTab(HomeTab.EDIT)
            }
            else -> {
                val now = System.currentTimeMillis()
                if (now - lastBackPressMs < 2000L) {
                    (context as? Activity)?.finish()
                } else {
                    lastBackPressMs = now
                    store.showToast("Press back again to exit")
                }
            }
        }
    }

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
                            onClick = { store.navigateToHomeTab(tab) },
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
                val updInfo = AppUpdateManager.updateInfo
                val updStatus = AppUpdateManager.status
                if (store.homeTab != HomeTab.CAPTURE &&
                    updInfo != null &&
                    (updStatus == MobileUpdateStatus.DOWNLOADING ||
                        updStatus == MobileUpdateStatus.DOWNLOADED ||
                        updStatus == MobileUpdateStatus.AVAILABLE)
                ) {
                    Surface(
                        color = palette.surfaceFloating,
                        shape = RoundedCornerShape(20.dp),
                        border = BorderStroke(0.8.dp, palette.accentPrimary.copy(alpha = 0.45f)),
                        shadowElevation = 6.dp,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .zIndex(11f)
                            .navigationBarsPadding()
                            .padding(bottom = 80.dp)
                            .clip(RoundedCornerShape(20.dp))
                            .clickable(enabled = updStatus != MobileUpdateStatus.DOWNLOADING) {
                                if (updStatus == MobileUpdateStatus.DOWNLOADED) {
                                    AppUpdateManager.openStoreOrInstall(context)?.let { store.showToast(it) }
                                } else {
                                    AppUpdateManager.retryDownload(context)
                                }
                            }
                    ) {
                        val pillText = when (updStatus) {
                            MobileUpdateStatus.DOWNLOADING -> "Downloading v${updInfo.version}… ${AppUpdateManager.downloadProgress}%"
                            MobileUpdateStatus.DOWNLOADED -> "Install update v${updInfo.version}"
                            else -> "Update v${updInfo.version} available"
                        }
                        Text(
                            pillText,
                            color = palette.accentPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)
                        )
                    }
                }
                if (store.homeTab != HomeTab.CAPTURE) {
                    ClypraBottomNavBar(
                        activeTab = store.homeTab,
                        hapticsEnabled = store.scenario.hapticsEnabled,
                        reduceMotion = store.scenario.reduceMotion,
                        onSelect = { store.navigateToHomeTab(it) },
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .zIndex(10f)
                            .navigationBarsPadding()
                            .padding(start = 18.dp, end = 18.dp, bottom = 2.dp)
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
            com.clypra.mobile.prototype.ui.sheets.DeleteProjectSheet(store, target)
        }
        if (store.activeProjectId == null && store.activeSheet == EditorSheet.SEND_TO_DESKTOP) {
            SendToDesktopModalSheet(store)
        }
        if (store.showDebugMenu) {
            DebugScenarioModalSheet(store)
        }
        SpotlightSearchOverlay(store)
    }
}


@Composable
internal fun HomeTabContent(store: PrototypeStore, columns: Int) {
    AnimatedContent(
        targetState = store.homeTab,
        transitionSpec = {
            if (store.scenario.reduceMotion) {
                fadeIn(tween(150)) togetherWith fadeOut(tween(120))
            } else {
                val dir = if (store.navDirection >= 0) 1 else -1
                (slideInHorizontally(animationSpec = tween(240, easing = FastOutSlowInEasing)) { width -> width * dir } togetherWith
                    fadeOut(animationSpec = tween(180)))
                    .apply { targetContentZIndex = 1f }
            }
        },
        label = "HomeTabSlide"
    ) { tab ->
        when (tab) {
            HomeTab.EDIT -> EditStudioHomeScreen(store)
            HomeTab.TEMPLATES -> TemplatesHubScreen(store, columns = if (columns == 1) 2 else columns)
            HomeTab.PROJECTS -> ProjectsListScreen(store, columns)
            HomeTab.CAPTURE -> CaptureScreen(store)
            HomeTab.SETTINGS -> SettingsScreen(store)
        }
    }
}
