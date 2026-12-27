package com.clypra.mobile.prototype.ui.components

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
import com.clypra.mobile.prototype.ui.capture.CaptureScreen
import com.clypra.mobile.prototype.ui.home.EditStudioHomeScreen
import com.clypra.mobile.prototype.ui.projects.ProjectsListScreen
import com.clypra.mobile.prototype.ui.settings.SettingsScreen
import com.clypra.mobile.prototype.ui.sheets.DebugScenarioModalSheet
import com.clypra.mobile.prototype.ui.sheets.NewProjectModalSheet
import com.clypra.mobile.prototype.ui.sheets.ProjectActionsSheet
import com.clypra.mobile.prototype.ui.templates.TemplatesHubScreen

internal val PRIMARY_NAV_TABS = listOf(
    HomeTab.EDIT,
    HomeTab.TEMPLATES,
    HomeTab.PROJECTS,
    HomeTab.SETTINGS
)

@Composable
internal fun ClypraBottomNavBar(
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
internal fun tabIconRes(tab: HomeTab): Int = when (tab) {
    HomeTab.EDIT -> ClypraIcons.Scissors
    HomeTab.TEMPLATES -> ClypraIcons.LaunchTemplates
    HomeTab.PROJECTS -> ClypraIcons.Folder
    HomeTab.CAPTURE -> ClypraIcons.LaunchCameraBooth
    HomeTab.SETTINGS -> ClypraIcons.Settings
}

internal fun tabLabel(tab: HomeTab): String = when (tab) {
    HomeTab.EDIT -> "Edit"
    HomeTab.TEMPLATES -> "Templates"
    HomeTab.PROJECTS -> "Projects"
    HomeTab.CAPTURE -> "Capture"
    HomeTab.SETTINGS -> "Settings"
}


@Composable
internal fun HeaderCircleButton(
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


@Composable
internal fun ActionSheetRow(@DrawableRes iconRes: Int, label: String, color: Color, onClick: () -> Unit) {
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
