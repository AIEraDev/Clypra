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
import com.clypra.mobile.prototype.ui.components.tabIconRes
import com.clypra.mobile.prototype.ui.components.tabLabel
import com.clypra.mobile.prototype.ui.capture.CaptureScreen
import com.clypra.mobile.prototype.ui.home.EditStudioHomeScreen
import com.clypra.mobile.prototype.ui.projects.ProjectsListScreen
import com.clypra.mobile.prototype.ui.settings.SettingsScreen
import com.clypra.mobile.prototype.ui.sheets.DebugScenarioModalSheet
import com.clypra.mobile.prototype.ui.sheets.NewProjectModalSheet
import com.clypra.mobile.prototype.ui.sheets.ProjectActionsSheet
import com.clypra.mobile.prototype.ui.templates.TemplatesHubScreen

@Composable
internal fun SettingsIconTile(@DrawableRes iconRes: Int, tint: Color, bg: Color) {
    Box(
        modifier = Modifier
            .size(30.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(bg),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = null,
            tint = tint,
            modifier = Modifier.size(16.dp)
        )
    }
}

@Composable
internal fun SettingsIndentedDivider(color: Color) {
    HorizontalDivider(
        thickness = 0.5.dp,
        color = color,
        modifier = Modifier.padding(start = 58.dp)
    )
}

@Composable
internal fun StorageLegendDot(color: Color, label: String) {
    val palette = LocalClypraPalette.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(color))
        Text(label, color = palette.textMuted, fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
internal fun ThemePreviewTile(
    title: String,
    isPreviewDark: Boolean,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val palette = LocalClypraPalette.current
    val canvasBg = if (isPreviewDark) Color(0xFF0E1319) else Color(0xFFF3F6FA)
    val barBg = if (isPreviewDark) Color(0xFF1A222C) else Color(0xFFFFFFFF)
    val trackMuted = if (isPreviewDark) Color(0xFF283444) else Color(0xFFD9E2EC)

    Surface(
        color = canvasBg,
        shape = RoundedCornerShape(11.dp),
        border = BorderStroke(
            width = if (selected) 1.5.dp else 0.75.dp,
            color = if (selected) palette.accentPrimary else palette.borderDefault
        ),
        modifier = modifier
            .height(82.dp)
            .clip(RoundedCornerShape(11.dp))
            .clickable(onClick = onClick)
    ) {
        Box(Modifier.fillMaxSize().padding(8.dp)) {
            // Mini editor mockup: preview pane + timeline tracks
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .clip(RoundedCornerShape(5.dp))
                        .background(barBg)
                ) {
                    Row(
                        Modifier.align(Alignment.CenterStart).padding(start = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Box(Modifier.width(18.dp).height(6.dp).clip(RoundedCornerShape(2.dp)).background(palette.accentPrimary.copy(alpha = 0.75f)))
                        Box(Modifier.width(12.dp).height(6.dp).clip(RoundedCornerShape(2.dp)).background(trackMuted))
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    Box(Modifier.weight(1.4f).height(7.dp).clip(RoundedCornerShape(2.dp)).background(palette.accentPrimary.copy(alpha = 0.65f)))
                    Box(Modifier.weight(1f).height(7.dp).clip(RoundedCornerShape(2.dp)).background(trackMuted))
                }
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        title,
                        color = if (isPreviewDark) Color.White else Color(0xFF0F172A),
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (selected) {
                        Box(
                            Modifier.size(16.dp).clip(CircleShape).background(palette.accentPrimary),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Outlined.Check, contentDescription = null, tint = palette.accentOnPrimary, modifier = Modifier.size(11.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun GroupedToggleRow(
    @DrawableRes iconRes: Int,
    iconTint: Color,
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    val palette = LocalClypraPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onCheckedChange(!checked) }
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        SettingsIconTile(
            iconRes = iconRes,
            tint = iconTint,
            bg = iconTint.copy(alpha = 0.14f)
        )
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(title, color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(subtitle, color = palette.textMuted, fontSize = 11.sp, lineHeight = 14.sp)
        }
        Spacer(Modifier.width(8.dp))
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

@Composable
internal fun SettingsSectionLabel(text: String) {
    val palette = LocalClypraPalette.current
    Text(
        text = text,
        color = palette.textMuted,
        fontSize = 10.5.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.9.sp,
        modifier = Modifier.padding(start = 6.dp)
    )
}


@Composable
internal fun SettingToggleRow(title: String, subtitle: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    val palette = LocalClypraPalette.current
    val hairline = if (palette.isDark) Color.White.copy(alpha = 0.07f) else palette.borderDefault
    Surface(
        color = if (palette.isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(12.dp),
        shadowElevation = if (palette.isDark) 0.dp else 1.dp,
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
