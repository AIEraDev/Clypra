package com.clypra.mobile.prototype.ui.settings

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
import androidx.compose.material.icons.outlined.ArrowCircleDown
import androidx.compose.material.icons.outlined.BugReport
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.ChatBubbleOutline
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
import com.clypra.mobile.prototype.R
import com.clypra.mobile.prototype.engine.ProxyManager
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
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
import com.clypra.mobile.prototype.BuildConfig
import com.clypra.mobile.prototype.logic.computeRealStorageMetrics
import com.clypra.mobile.prototype.logic.formatStorageSize
import com.clypra.mobile.prototype.persistence.RealStorageSnapshot
import com.clypra.mobile.prototype.persistence.UnifiedMobileCache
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
import com.clypra.mobile.prototype.ui.sheets.DebugScenarioModalSheet
import com.clypra.mobile.prototype.ui.sheets.NewProjectModalSheet
import com.clypra.mobile.prototype.ui.sheets.ProjectActionsSheet
import com.clypra.mobile.prototype.ui.templates.TemplatesHubScreen

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun SettingsScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val hairline = if (isDark) Color.White.copy(alpha = 0.065f) else palette.borderDefault
    val cardBg = if (isDark) palette.surfaceCard else Color.White
    val scrollState = rememberScrollState()
    val showStickyBar by remember { derivedStateOf { scrollState.value > 20 } }
    var searchBtnCenter by remember { mutableStateOf(Offset.Unspecified) }
    var storageSnapshot by remember {
        mutableStateOf(RealStorageSnapshot(0L, 0L, 0L, 0, 0L))
    }
    var storageScanTrigger by remember { mutableStateOf(0) }
    var showClearExportsConfirm by remember { mutableStateOf(false) }
    var transitionBtnCenter by remember { mutableStateOf(Offset.Unspecified) }
    var showFeedbackSheet by remember { mutableStateOf(false) }

    val context = LocalContext.current
    ProxyManager.init(context)
    val proxyRev = ProxyManager.revision
    LaunchedEffect(store.projects.size, proxyRev, storageScanTrigger) {
        storageSnapshot = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            UnifiedMobileCache.scan(context)
        }
    }
    val realMetrics = remember(storageSnapshot) {
        computeRealStorageMetrics(
            draftsAndMediaBytes = storageSnapshot.draftsAndMediaBytes,
            cacheBytes = storageSnapshot.cacheBytes,
            proxyBytes = storageSnapshot.proxyBytes,
            exportsBytes = storageSnapshot.exportsBytes
        )
    }
    val draftFraction = realMetrics.draftFraction
    val cacheFraction = realMetrics.cacheFraction
    val proxyFraction = realMetrics.proxyFraction
    val exportsFraction = realMetrics.exportsFraction
    val cachedCount = storageSnapshot.cacheFileCount
    val canClearCache = storageSnapshot.cacheBytes > 0L || store.catalogRepo.cachedCount > 0
    val canClearProxies = storageSnapshot.proxyBytes > 0L
    val canClearExports = storageSnapshot.exportsBytes > 0L

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .verticalScroll(scrollState)
                .navigationBarsPadding()
                .padding(start = 16.dp, end = 16.dp, top = 60.dp, bottom = 104.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            // 1. Studio Workspace Hero Card
            Surface(
                color = cardBg,
                shape = RoundedCornerShape(14.dp),
                shadowElevation = if (isDark) 0.dp else 1.5.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(
                                    Brush.linearGradient(
                                        colors = listOf(Color(0xFF151C24), Color(0xFF0B0E12))
                                    )
                                ),
                            contentAlignment = Alignment.Center
                        ) {
                            Image(
                                painter = painterResource(R.drawable.clypra_mark),
                                contentDescription = "Clypra",
                                contentScale = ContentScale.Fit,
                                colorFilter = ColorFilter.tint(palette.accentPrimary),
                                modifier = Modifier.width(28.dp)
                            )
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(7.dp)
                            ) {
                                Text(
                                    "Clypra Studio",
                                    color = palette.textPrimary,
                                    fontSize = 15.5.sp,
                                    fontWeight = FontWeight.Bold
                                )
                                Surface(
                                    color = if (store.scenario.isOnline) Color(0xFF22C55E).copy(alpha = 0.14f)
                                    else palette.warning.copy(alpha = 0.16f),
                                    shape = RoundedCornerShape(6.dp)
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .size(5.dp)
                                                .clip(CircleShape)
                                                .background(if (store.scenario.isOnline) Color(0xFF22C55E) else palette.warning)
                                        )
                                        Text(
                                            if (store.scenario.isOnline) "Online" else "Offline",
                                            color = if (store.scenario.isOnline) Color(0xFF22C55E) else palette.warning,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                            }
                            Text(
                                "${store.projects.size} drafts · $cachedCount cached · ${store.defaultAspect} · ${store.defaultFps} fps",
                                color = palette.textMuted,
                                fontSize = 11.5.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    HorizontalDivider(
                        thickness = 0.5.dp,
                        color = hairline,
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { store.activeSheet = EditorSheet.SEND_TO_DESKTOP }
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        SettingsIconTile(
                            iconRes = ClypraIcons.LaunchPhoneTransfer,
                            tint = palette.accentPrimary,
                            bg = palette.accentPrimary.copy(alpha = 0.14f)
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            Text(
                                "Send & Pair with Desktop",
                                color = palette.textPrimary,
                                fontSize = 13.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                "Continue timeline edits on Mac or Windows",
                                color = palette.textMuted,
                                fontSize = 11.sp
                            )
                        }
                        Icon(
                            imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                            contentDescription = null,
                            tint = palette.textMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            // 2. APPEARANCE
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                SettingsSectionLabel("APPEARANCE")
                Surface(
                    color = cardBg,
                    shape = RoundedCornerShape(14.dp),
                    shadowElevation = if (isDark) 0.dp else 1.5.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        // Visual 2-up Theme Preview Picker
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 14.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            ThemePreviewTile(
                                title = "Dark",
                                isPreviewDark = true,
                                selected = store.darkTheme,
                                onClick = { store.toggleTheme(targetDark = true, origin = transitionBtnCenter) },
                                modifier = Modifier.weight(1f)
                            )
                            ThemePreviewTile(
                                title = "Light",
                                isPreviewDark = false,
                                selected = !store.darkTheme,
                                onClick = { store.toggleTheme(targetDark = false, origin = transitionBtnCenter) },
                                modifier = Modifier.weight(1f)
                            )
                        }
                        HorizontalDivider(thickness = 0.5.dp, color = hairline, modifier = Modifier.padding(start = 16.dp))

                        // Theme Transition Picker (borderless inline inside group)
                        Column(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                SettingsIconTile(
                                    iconRes = if (isDark) ClypraIcons.ThemeDark else ClypraIcons.ThemeLight,
                                    tint = palette.accentPrimary,
                                    bg = palette.accentPrimary.copy(alpha = 0.14f)
                                )
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                    Text(
                                        "Theme Transition",
                                        color = palette.textPrimary,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    val statusLine = if (store.themeTransitionStyle == ThemeTransitionStyle.RANDOM && store.lastPlayedThemeTransition != null) {
                                        "Last: ${store.lastPlayedThemeTransition!!.displayName}"
                                    } else {
                                        store.themeTransitionStyle.description
                                    }
                                    Text(statusLine, color = palette.textMuted, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                }
                                Spacer(Modifier.width(8.dp))
                                Button(
                                    onClick = { store.toggleTheme(origin = transitionBtnCenter) },
                                    modifier = Modifier
                                        .height(30.dp)
                                        .onGloballyPositioned { coords ->
                                            val pos = coords.positionInRoot()
                                            transitionBtnCenter = Offset(pos.x + coords.size.width / 2f, pos.y + coords.size.height / 2f)
                                        },
                                    shape = RoundedCornerShape(8.dp),
                                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = palette.accentPrimary,
                                        contentColor = palette.accentOnPrimary
                                    )
                                ) {
                                    Text("Preview", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                ThemeTransitionStyle.entries.chunked(3).forEach { row ->
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        row.forEach { style ->
                                            val active = store.themeTransitionStyle == style
                                            Surface(
                                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                                shape = RoundedCornerShape(8.dp),
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .height(32.dp)
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .clickable {
                                                        store.themeTransitionStyle = style
                                                        store.toggleTheme(origin = transitionBtnCenter)
                                                    }
                                            ) {
                                                Box(contentAlignment = Alignment.Center) {
                                                    Text(
                                                        style.shortLabel,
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
                        SettingsIndentedDivider(hairline)

                        // Launch Splash Replay
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            SettingsIconTile(
                                iconRes = ClypraIcons.Play,
                                tint = Color(0xFF38BDF8),
                                bg = Color(0xFF38BDF8).copy(alpha = 0.14f)
                            )
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text("Launch Splash", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                Text("Cinema Frame Splice", color = palette.textMuted, fontSize = 11.sp)
                            }
                            Surface(
                                color = palette.surfaceRaised,
                                shape = RoundedCornerShape(8.dp),
                                modifier = Modifier
                                    .height(30.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { store.splashReplayTrigger++ }
                            ) {
                                Box(Modifier.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                                    Text("Replay", color = palette.accentPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                        SettingsIndentedDivider(hairline)

                        // Reduce Motion
                        GroupedToggleRow(
                            iconRes = ClypraIcons.Layers,
                            iconTint = Color(0xFFA78BFA),
                            title = "Reduce Motion",
                            subtitle = "Replace springs with calm fades",
                            checked = store.scenario.reduceMotion,
                            onCheckedChange = { store.scenario = store.scenario.copy(reduceMotion = it) }
                        )
                    }
                }
            }

            // 3. EDITING & PLAYBACK
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                SettingsSectionLabel("EDITING & PLAYBACK")
                Surface(
                    color = cardBg,
                    shape = RoundedCornerShape(14.dp),
                    shadowElevation = if (isDark) 0.dp else 1.5.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        // Default Aspect Ratio with icons
                        Column(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text("Default Aspect Ratio", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(
                                    "9:16" to ClypraIcons.RatioVertical,
                                    "4:5" to ClypraIcons.RatioVertical,
                                    "16:9" to ClypraIcons.RatioWidescreen,
                                    "1:1" to ClypraIcons.RatioSquare,
                                    "21:9" to ClypraIcons.RatioUltrawide
                                ).forEach { (ratio, iconRes) ->
                                    val sel = store.defaultAspect == ratio
                                    Surface(
                                        color = if (sel) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                        shape = RoundedCornerShape(8.dp),
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(42.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable { store.defaultAspect = ratio }
                                    ) {
                                        Column(
                                            horizontalAlignment = Alignment.CenterHorizontally,
                                            verticalArrangement = Arrangement.Center
                                        ) {
                                            Icon(
                                                painter = painterResource(iconRes),
                                                contentDescription = ratio,
                                                tint = if (sel) palette.accentPrimary else palette.textMuted,
                                                modifier = Modifier.size(14.dp)
                                            )
                                            Spacer(Modifier.height(1.dp))
                                            Text(
                                                ratio,
                                                color = if (sel) palette.accentPrimary else palette.textPrimary.copy(alpha = 0.85f),
                                                fontSize = 11.sp,
                                                fontWeight = if (sel) FontWeight.SemiBold else FontWeight.Medium
                                            )
                                        }
                                    }
                                }
                            }
                        }
                        HorizontalDivider(thickness = 0.5.dp, color = hairline, modifier = Modifier.padding(start = 16.dp))

                        // Default Frame Rate
                        Column(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text("Default Frame Rate", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(24, 30, 60).forEach { fps ->
                                    val sel = store.defaultFps == fps
                                    Surface(
                                        color = if (sel) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                        shape = RoundedCornerShape(8.dp),
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(34.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable { store.defaultFps = fps }
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                "$fps fps",
                                                color = if (sel) palette.accentPrimary else palette.textPrimary.copy(alpha = 0.85f),
                                                fontSize = 12.sp,
                                                fontWeight = if (sel) FontWeight.SemiBold else FontWeight.Medium
                                            )
                                        }
                                    }
                                }
                            }
                        }
                        HorizontalDivider(thickness = 0.5.dp, color = hairline, modifier = Modifier.padding(start = 16.dp))

                        // Preview Quality (desktop-aligned)
                        Column(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text("Preview Quality", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf("Full", "High", "Med", "Low").forEach { q ->
                                    val sel = store.previewQuality == q
                                    Surface(
                                        color = if (sel) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                        shape = RoundedCornerShape(8.dp),
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(32.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable { store.previewQuality = q }
                                    ) {
                                        Box(contentAlignment = Alignment.Center) {
                                            Text(
                                                q,
                                                color = if (sel) palette.accentPrimary else palette.textPrimary.copy(alpha = 0.85f),
                                                fontSize = 11.5.sp,
                                                fontWeight = if (sel) FontWeight.SemiBold else FontWeight.Medium
                                            )
                                        }
                                    }
                                }
                            }
                        }
                        HorizontalDivider(thickness = 0.5.dp, color = hairline, modifier = Modifier.padding(start = 16.dp))

                        GroupedToggleRow(
                            iconRes = ClypraIcons.Video,
                            iconTint = Color(0xFF34D399),
                            title = "Proxy Editing",
                            subtitle = "Auto-generate 540p HW proxies",
                            checked = store.proxyEditingEnabled,
                            onCheckedChange = { store.proxyEditingEnabled = it }
                        )
                        SettingsIndentedDivider(hairline)
                        GroupedToggleRow(
                            iconRes = ClypraIcons.Recent,
                            iconTint = Color(0xFF60A5FA),
                            title = "Auto-Save Drafts",
                            subtitle = "Keep timeline recovery snapshots updated",
                            checked = store.autoSaveEnabled,
                            onCheckedChange = { store.autoSaveEnabled = it }
                        )
                        SettingsIndentedDivider(hairline)
                        GroupedToggleRow(
                            iconRes = ClypraIcons.ToolbarSnapOn,
                            iconTint = palette.accentPrimary,
                            title = "Magnetic Snap",
                            subtitle = "Snap clips to playhead and adjacent edges",
                            checked = store.scenario.magneticSnapEnabled,
                            onCheckedChange = { store.scenario = store.scenario.copy(magneticSnapEnabled = it) }
                        )
                        SettingsIndentedDivider(hairline)
                        GroupedToggleRow(
                            iconRes = ClypraIcons.Settings,
                            iconTint = Color(0xFFF59E0B),
                            title = "Haptic Feedback",
                            subtitle = "Subtle detent on snap, split, trim, and drop",
                            checked = store.scenario.hapticsEnabled,
                            onCheckedChange = { store.scenario = store.scenario.copy(hapticsEnabled = it) }
                        )
                    }
                }
            }

            // 4. NETWORK & STORAGE
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                SettingsSectionLabel("NETWORK & STORAGE")
                Surface(
                    color = cardBg,
                    shape = RoundedCornerShape(14.dp),
                    shadowElevation = if (isDark) 0.dp else 1.5.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        GroupedToggleRow(
                            iconRes = ClypraIcons.LaunchTemplates,
                            iconTint = Color(0xFF22C55E),
                            title = "Online Mode",
                            subtitle = "Fetch live captions, FX, and templates",
                            checked = store.scenario.isOnline,
                            onCheckedChange = { store.scenario = store.scenario.copy(isOnline = it) }
                        )
                        SettingsIndentedDivider(hairline)

                        // Visual storage breakdown bar + clear action
                        Column(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    "Storage & Cache",
                                    color = palette.textPrimary,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.weight(1f)
                                )
                                Text(
                                    formatStorageSize(storageSnapshot.totalBytes),
                                    color = palette.textMuted,
                                    style = TextStyle(
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        fontFeatureSettings = "tnum"
                                    )
                                )
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(7.dp)
                                    .clip(CircleShape)
                                    .background(palette.surfaceRaised),
                                horizontalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                if (draftFraction > 0f) {
                                    Box(Modifier.weight(draftFraction).fillMaxHeight().background(palette.accentPrimary))
                                }
                                if (cacheFraction > 0f) {
                                    Box(Modifier.weight(cacheFraction).fillMaxHeight().background(Color(0xFF34D399)))
                                }
                                if (proxyFraction > 0f) {
                                    Box(Modifier.weight(proxyFraction).fillMaxHeight().background(Color(0xFFF59E0B)))
                                }
                                if (exportsFraction > 0f) {
                                    Box(Modifier.weight(exportsFraction).fillMaxHeight().background(Color(0xFF38BDF8)))
                                }
                            }
                            Column(
                                modifier = Modifier.fillMaxWidth(),
                                verticalArrangement = Arrangement.spacedBy(5.dp)
                            ) {
                                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    StorageLegendDot(palette.accentPrimary, "Media (${formatStorageSize(storageSnapshot.draftsAndMediaBytes)})")
                                    StorageLegendDot(Color(0xFF34D399), "Cache (${formatStorageSize(storageSnapshot.cacheBytes)})")
                                }
                                if (storageSnapshot.proxyBytes > 0L || storageSnapshot.exportsBytes > 0L) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                        if (storageSnapshot.proxyBytes > 0L) {
                                            StorageLegendDot(Color(0xFFF59E0B), "Proxies (${formatStorageSize(storageSnapshot.proxyBytes)})")
                                        }
                                        if (storageSnapshot.exportsBytes > 0L) {
                                            StorageLegendDot(Color(0xFF38BDF8), "Exports (${formatStorageSize(storageSnapshot.exportsBytes)})")
                                        }
                                    }
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Surface(
                                    color = palette.surfaceRaised,
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(30.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(enabled = canClearCache) {
                                            store.catalogRepo.clearCache()
                                            val result = UnifiedMobileCache.clearRegenerableCaches(context, includeProxies = false)
                                            storageScanTrigger++
                                            store.showToast("Cleared cache · ${formatStorageSize(result.freedBytes)}")
                                        }
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Text(
                                            "Clear Cache",
                                            color = if (canClearCache) palette.textPrimary else palette.textMuted,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1
                                        )
                                    }
                                }
                                Surface(
                                    color = palette.surfaceRaised,
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(30.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(enabled = canClearProxies) {
                                            val result = UnifiedMobileCache.clearProxies(context)
                                            ProxyManager.clearAll(context)
                                            storageScanTrigger++
                                            store.showToast("Cleared proxies · ${formatStorageSize(result.freedBytes)}")
                                        }
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Text(
                                            "Clear Proxies",
                                            color = if (canClearProxies) palette.textPrimary else palette.textMuted,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1
                                        )
                                    }
                                }
                                Surface(
                                    color = palette.surfaceRaised,
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(30.dp)
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(enabled = canClearExports) {
                                            showClearExportsConfirm = true
                                        }
                                ) {
                                    Box(contentAlignment = Alignment.Center) {
                                        Text(
                                            "Clear Exports",
                                            color = if (canClearExports) palette.textPrimary else palette.textMuted,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 5. ABOUT & DIAGNOSTICS
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                SettingsSectionLabel("ABOUT")
                Surface(
                    color = cardBg,
                    shape = RoundedCornerShape(14.dp),
                    shadowElevation = if (isDark) 0.dp else 1.5.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { store.showToast("Clypra Mobile v${BuildConfig.VERSION_NAME}") }
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(palette.surfaceRaised),
                                contentAlignment = Alignment.Center
                            ) {
                                Image(
                                    painter = painterResource(R.drawable.clypra_mark),
                                    contentDescription = "Clypra",
                                    contentScale = ContentScale.Fit,
                                    colorFilter = ColorFilter.tint(palette.textPrimary),
                                    modifier = Modifier.width(18.dp)
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text("Clypra Mobile", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                Text(if (store.engineSession.isEngineReady) "Ready" else "Starting…", color = if (store.engineSession.isEngineReady) Color(0xFF22C55E) else palette.textMuted, fontSize = 11.sp)
                            }
                            Text(
                                "v${BuildConfig.VERSION_NAME}",
                                color = palette.textMuted,
                                style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.5.sp, fontFeatureSettings = "tnum")
                            )
                        }
                        SettingsIndentedDivider(hairline)
                        val updStatus = AppUpdateManager.status
                        val updInfo = AppUpdateManager.updateInfo
                        val updProgress = AppUpdateManager.downloadProgress
                        val updSub = when (updStatus) {
                            MobileUpdateStatus.CHECKING -> "Checking for updates…"
                            MobileUpdateStatus.DOWNLOADING -> "Downloading v${updInfo?.version ?: ""}… $updProgress%"
                            MobileUpdateStatus.DOWNLOADED -> "v${updInfo?.version ?: ""} ready — tap to install"
                            MobileUpdateStatus.AVAILABLE -> "v${updInfo?.version ?: ""} available — tap to download"
                            MobileUpdateStatus.UP_TO_DATE -> "You're up to date"
                            MobileUpdateStatus.ERROR -> AppUpdateManager.errorMessage ?: "Tap to retry update"
                            MobileUpdateStatus.IDLE -> "Check for new mobile releases"
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    when (updStatus) {
                                        MobileUpdateStatus.DOWNLOADED -> {
                                            AppUpdateManager.openStoreOrInstall(context)?.let { store.showToast(it) }
                                        }
                                        MobileUpdateStatus.AVAILABLE -> {
                                            AppUpdateManager.retryDownload(context)
                                        }
                                        MobileUpdateStatus.ERROR -> {
                                            if (updInfo != null) {
                                                AppUpdateManager.retryDownload(context)
                                            } else {
                                                AppUpdateManager.check(context, silent = false, autoDownload = true)
                                            }
                                        }
                                        MobileUpdateStatus.DOWNLOADING, MobileUpdateStatus.CHECKING -> Unit
                                        else -> {
                                            AppUpdateManager.check(context, silent = false, autoDownload = true)
                                        }
                                    }
                                }
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(
                                        if (updStatus == MobileUpdateStatus.DOWNLOADED || updStatus == MobileUpdateStatus.AVAILABLE) {
                                            palette.accentPrimary.copy(alpha = 0.14f)
                                        } else {
                                            palette.surfaceRaised
                                        }
                                    ),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.ArrowCircleDown,
                                    contentDescription = null,
                                    tint = if (updStatus == MobileUpdateStatus.DOWNLOADED || updStatus == MobileUpdateStatus.AVAILABLE) palette.accentPrimary else palette.textMuted,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text(
                                    if (updStatus == MobileUpdateStatus.DOWNLOADED) "Install Update" else "App Updates",
                                    color = palette.textPrimary,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(updSub, color = if (updStatus == MobileUpdateStatus.DOWNLOADED) palette.accentPrimary else palette.textMuted, fontSize = 11.sp)
                            }
                            if (updStatus == MobileUpdateStatus.DOWNLOADED) {
                                Surface(color = palette.accentPrimary.copy(alpha = 0.16f), shape = RoundedCornerShape(8.dp)) {
                                    Text(
                                        "Update",
                                        color = palette.accentPrimary,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                                    )
                                }
                            } else {
                                Icon(
                                    imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                    contentDescription = null,
                                    tint = palette.textMuted,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                        SettingsIndentedDivider(hairline)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    val report = com.clypra.mobile.prototype.persistence.DiagnosticsExporter.buildReport(
                                        appVersion = BuildConfig.VERSION_NAME,
                                        platformLabel = "Android ${android.os.Build.VERSION.RELEASE} (SDK ${android.os.Build.VERSION.SDK_INT})",
                                        deviceLabel = "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}",
                                        projectCount = store.projects.size,
                                        storageTotalLabel = formatStorageSize(storageSnapshot.totalBytes),
                                        cacheLabel = formatStorageSize(storageSnapshot.cacheBytes),
                                        proxiesLabel = formatStorageSize(storageSnapshot.proxyBytes),
                                        exportsLabel = formatStorageSize(storageSnapshot.exportsBytes),
                                        magneticSnap = store.scenario.magneticSnapEnabled,
                                        proxyEditing = store.proxyEditingEnabled,
                                        autoSave = store.autoSaveEnabled,
                                        isOnline = store.scenario.isOnline
                                    )
                                    val clipboard = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                                    clipboard?.setPrimaryClip(android.content.ClipData.newPlainText("Clypra Diagnostics", report))
                                    store.showToast("Copied redacted diagnostics")
                                }
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(palette.surfaceRaised),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Description,
                                    contentDescription = null,
                                    tint = palette.textMuted,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text("Copy Diagnostics", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                Text("Local redacted snapshot · zero tracking", color = palette.textMuted, fontSize = 11.sp)
                            }
                            Icon(
                                imageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                contentDescription = null,
                                tint = palette.textMuted,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                        SettingsIndentedDivider(hairline)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { showFeedbackSheet = true }
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(palette.accentPrimary.copy(alpha = 0.14f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.ChatBubbleOutline,
                                    contentDescription = null,
                                    tint = palette.accentPrimary,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text("Send Feedback", color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                Text("Report a bug, request a feature, or share thoughts", color = palette.textMuted, fontSize = 11.sp)
                            }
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
        }

        // Solid-opaque sticky header
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .align(Alignment.TopCenter)
                .background(if (showStickyBar) palette.bgCanvas else Color.Transparent)
                .statusBarsPadding()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "Settings",
                    color = palette.textPrimary,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.5).sp,
                    modifier = Modifier.weight(1f)
                )
                Box(
                    modifier = Modifier.onGloballyPositioned { coords ->
                        val pos = coords.positionInRoot()
                        searchBtnCenter = Offset(pos.x + coords.size.width / 2f, pos.y + coords.size.height / 2f)
                    }
                ) {
                    HeaderCircleButton(
                        iconRes = ClypraIcons.Search,
                        contentDescription = "Search settings",
                        tint = palette.textPrimary,
                        bg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f),
                        onClick = { store.openSpotlight(origin = searchBtnCenter) }
                    )
                }
            }
            if (showStickyBar) {
                HorizontalDivider(thickness = 0.5.dp, color = hairline)
            }
        }
    }
    if (showFeedbackSheet) {
        FeedbackModalSheet(store = store, onDismiss = { showFeedbackSheet = false })
    }
    if (showClearExportsConfirm) {
        AlertDialog(
            onDismissRequest = { showClearExportsConfirm = false },
            title = { Text("Clear internal exports?") },
            text = { Text("Frees ${formatStorageSize(storageSnapshot.exportsBytes)} inside Clypra. Videos already saved to Movies / Clypra stay untouched.") },
            confirmButton = {
                Button(
                    onClick = {
                        showClearExportsConfirm = false
                        val result = UnifiedMobileCache.clearExports(context)
                        storageScanTrigger++
                        store.showToast("Cleared exports · ${formatStorageSize(result.freedBytes)}")
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary)
                ) { Text("Clear Exports") }
            },
            dismissButton = {
                TextButton(onClick = { showClearExportsConfirm = false }) { Text("Cancel") }
            }
        )
    }
}
