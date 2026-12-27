package com.clypra.mobile.prototype.ui

import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
import com.clypra.mobile.prototype.model.CatalogRepository
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.HomeTab
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraGoogleSansFlex
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import kotlinx.coroutines.delay
import kotlin.math.cos
import kotlin.math.sin

private enum class SearchScope(val label: String) {
    ALL("All"),
    PROJECTS("Projects"),
    TEMPLATES("Templates"),
    FX("FX & Media"),
    COMMANDS("Commands")
}

private sealed class SpotlightEntry(val key: String, val section: String) {
    class ProjectHit(val project: Project, val durationLabel: String) : SpotlightEntry("p-${project.id}", "PROJECTS")
    class CatalogHit(val item: CatalogItem, val cached: Boolean) : SpotlightEntry("c-${item.id}", "CATALOG")
    class CommandHit(
        val id: String,
        val trigger: String,
        val title: String,
        val subtitle: String,
        @DrawableRes val iconRes: Int,
        val action: () -> Unit
    ) : SpotlightEntry("cmd-$id", "COMMANDS")
}

/**
 * Flagship universal Spotlight Command Palette:
 * - Origin-anchored spring morph directly out of the tapped Search glass button
 * - Arc-style animated cyan focus rim glow while active
 * - Live fuzzy search + cyan character highlighting across Projects, Catalog, & Commands
 * - Power-user `>` command prefix and `#` tag/aspect filter
 * - Match timing badge, recent history, trending chips, haptic ticks, and BackHandler
 */
@Composable
fun SpotlightSearchOverlay(store: PrototypeStore) {
    if (!store.showSpotlightSearch) return

    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val haptic = LocalHapticFeedback.current
    val keyboard = LocalSoftwareKeyboardController.current
    val focusRequester = remember { FocusRequester() }
    val density = LocalDensity.current
    val hairline = if (isDark) Color.White.copy(alpha = 0.08f) else palette.borderDefault

    var query by remember { mutableStateOf("") }
    var scope by remember { mutableStateOf(SearchScope.ALL) }
    var lastPrefixMode by remember { mutableStateOf("") }

    // Physical spring reveal progress (0 -> 1)
    val enterAnim = remember { Animatable(0f) }
    val isClosing = remember { mutableStateOf(false) }

    val closeSpotlight: () -> Unit = {
        keyboard?.hide()
        store.showSpotlightSearch = false
    }

    BackHandler(enabled = true) { closeSpotlight() }

    LaunchedEffect(Unit) {
        if (store.scenario.hapticsEnabled) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }
        if (store.scenario.reduceMotion) {
            enterAnim.animateTo(1f, tween(120))
        } else {
            enterAnim.animateTo(
                targetValue = 1f,
                animationSpec = spring(dampingRatio = 0.84f, stiffness = Spring.StiffnessMediumLow)
            )
        }
    }

    LaunchedEffect(Unit) {
        delay(65L)
        try { focusRequester.requestFocus() } catch (_: Exception) { }
    }

    // Subtle haptic feedback when activating `>` command or `#` tag prefix mode
    val prefixMode = when {
        query.startsWith(">") -> ">"
        query.startsWith("#") -> "#"
        else -> ""
    }
    LaunchedEffect(prefixMode) {
        if (prefixMode.isNotEmpty() && prefixMode != lastPrefixMode && store.scenario.hapticsEnabled) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }
        lastPrefixMode = prefixMode
    }

    // Arc-style sweeping cyan focus rim
    val infiniteTransition = rememberInfiniteTransition(label = "SpotlightRim")
    val rimAngle by infiniteTransition.animateFloat(
        initialValue = 0f,
        targetValue = (Math.PI * 2.0).toFloat(),
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 3600, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "RimAngle"
    )

    // Power-user command registry
    val allCommands = remember(store.darkTheme, store.scenario.showFrameHud, store.scenario.isOnline, store.homeTab) {
        listOf(
            SpotlightEntry.CommandHit(
                id = "new_9_16",
                trigger = ">new 9:16",
                title = "New Vertical Reel (9:16)",
                subtitle = "Create a blank 1080×1920 project",
                iconRes = ClypraIcons.RatioVertical
            ) {
                store.createProject("New Reel", "9:16", openPickerAfter = false)
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "new_16_9",
                trigger = ">new 16:9",
                title = "New Widescreen Video (16:9)",
                subtitle = "Create a blank 1920×1080 project",
                iconRes = ClypraIcons.RatioWidescreen
            ) {
                store.createProject("New Video", "16:9", openPickerAfter = false)
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "new_1_1",
                trigger = ">new 1:1",
                title = "New Square Post (1:1)",
                subtitle = "Create a blank 1080×1080 project",
                iconRes = ClypraIcons.RatioSquare
            ) {
                store.createProject("Square Post", "1:1", openPickerAfter = false)
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "theme",
                trigger = ">theme",
                title = "Toggle ${if (store.darkTheme) "Light" else "Dark"} Mode",
                subtitle = "Runs active theme transition (${store.themeTransitionStyle.shortLabel})",
                iconRes = if (store.darkTheme) ClypraIcons.ThemeLight else ClypraIcons.ThemeDark
            ) {
                val origin = store.spotlightOrigin
                closeSpotlight()
                store.toggleTheme(targetDark = !store.darkTheme, origin = origin)
            },
            SpotlightEntry.CommandHit(
                id = "captions",
                trigger = ">captions",
                title = "Auto-Captions",
                subtitle = "Open Captions sheet on latest project",
                iconRes = ClypraIcons.CaptionsTab
            ) {
                val target = store.projects.firstOrNull()
                if (target != null) store.openProject(target.id) else store.createProject("Quick Captions", store.defaultAspect, false)
                store.activeSheet = EditorSheet.CAPTIONS
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "camera",
                trigger = ">camera",
                title = "Open Camera Capture",
                subtitle = "Record clips directly into Clypra",
                iconRes = ClypraIcons.LaunchCameraBooth
            ) {
                store.homeTab = HomeTab.CAPTURE
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "desktop",
                trigger = ">desktop",
                title = "Send to Desktop",
                subtitle = "LocalSend v2 transfer to Clypra Desktop",
                iconRes = ClypraIcons.LaunchPhoneTransfer
            ) {
                store.activeSheet = EditorSheet.SEND_TO_DESKTOP
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "fps",
                trigger = ">fps",
                title = "${if (store.scenario.showFrameHud) "Hide" else "Show"} Frame-Time HUD",
                subtitle = "Live FPS & ms overlay for dev profiling",
                iconRes = ClypraIcons.Settings
            ) {
                store.scenario = store.scenario.copy(showFrameHud = !store.scenario.showFrameHud)
                store.showToast("Frame-Time HUD ${if (store.scenario.showFrameHud) "ON" else "OFF"}")
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "offline",
                trigger = ">offline",
                title = "Switch ${if (store.scenario.isOnline) "Offline" else "Online"} Mode",
                subtitle = "Test offline catalog cache fallback",
                iconRes = ClypraIcons.Folder
            ) {
                store.scenario = store.scenario.copy(isOnline = !store.scenario.isOnline)
                store.showToast("Network mode: ${if (store.scenario.isOnline) "Online" else "Offline"}")
                closeSpotlight()
            },
            SpotlightEntry.CommandHit(
                id = "debug",
                trigger = ">debug",
                title = "Open Debug Scenario Menu",
                subtitle = "Switch fixtures, battery, slow load & errors",
                iconRes = ClypraIcons.Edit
            ) {
                closeSpotlight()
                store.showDebugMenu = true
            },
            SpotlightEntry.CommandHit(
                id = "settings",
                trigger = ">settings",
                title = "Open Settings",
                subtitle = "Theme transitions, haptics, snap & motion",
                iconRes = ClypraIcons.Settings
            ) {
                store.homeTab = HomeTab.SETTINGS
                closeSpotlight()
            }
        )
    }

    // Compute live universal results + query latency in ms
    val searchStartNs = remember(query, scope, store.projects, store.scenario.isOnline) { System.nanoTime() }
    val results: List<SpotlightEntry> = remember(query, scope, store.projects, store.scenario.isOnline, allCommands) {
        val raw = query.trim()
        val lower = raw.lowercase()
        val out = mutableListOf<SpotlightEntry>()

        when {
            lower.startsWith(">") -> {
                val cmdQuery = lower.removePrefix(">").trim()
                allCommands.filter {
                    cmdQuery.isEmpty() ||
                        fuzzyMatch(it.trigger.lowercase(), cmdQuery) ||
                        fuzzyMatch(it.title.lowercase(), cmdQuery) ||
                        it.subtitle.lowercase().contains(cmdQuery)
                }.forEach { out.add(it) }
            }
            lower.startsWith("#") -> {
                val tag = lower.removePrefix("#").trim()
                store.projects.filter { p ->
                    tag.isEmpty() ||
                        (tag == "missing" && p.missingAssetCount > 0) ||
                        p.aspectRatio.lowercase().contains(tag) ||
                        p.name.lowercase().contains(tag)
                }.forEach { out.add(SpotlightEntry.ProjectHit(it, store.formatTimecode(it.totalDurationSec))) }

                CatalogRepository.allCatalogItems.filter { item ->
                    val available = store.scenario.isOnline || item.isBuiltIn || store.catalogRepo.isCached(item.id)
                    if (!available) return@filter false
                    tag.isEmpty() ||
                        (tag == "builtin" && item.isBuiltIn) ||
                        (tag == "cached" && store.catalogRepo.isCached(item.id)) ||
                        item.category.lowercase().contains(tag) ||
                        item.kind.displayName.lowercase().contains(tag) ||
                        item.title.lowercase().contains(tag)
                }.forEach { out.add(SpotlightEntry.CatalogHit(it, store.catalogRepo.isCached(it.id))) }
            }
            else -> {
                val includeProjects = scope == SearchScope.ALL || scope == SearchScope.PROJECTS
                val includeTemplates = scope == SearchScope.ALL || scope == SearchScope.TEMPLATES
                val includeFx = scope == SearchScope.ALL || scope == SearchScope.FX
                val includeCommands = scope == SearchScope.COMMANDS || (scope == SearchScope.ALL && lower.isNotEmpty())

                if (includeProjects) {
                    store.projects.filter {
                        lower.isEmpty() || fuzzyMatch(it.name.lowercase(), lower) || it.aspectRatio.lowercase().contains(lower)
                    }.forEach { out.add(SpotlightEntry.ProjectHit(it, store.formatTimecode(it.totalDurationSec))) }
                }

                if (includeTemplates) {
                    CatalogRepository.allCatalogItems.filter {
                        it.kind in listOf(CatalogKind.TEXT_TEMPLATE, CatalogKind.TEXT_EFFECT, CatalogKind.CAPTION_STYLE) &&
                            (lower.isEmpty() || fuzzyMatch(it.title.lowercase(), lower) || it.category.lowercase().contains(lower))
                    }.forEach { out.add(SpotlightEntry.CatalogHit(it, store.catalogRepo.isCached(it.id))) }
                }

                if (includeFx) {
                    CatalogRepository.allCatalogItems.filter {
                        it.kind !in listOf(CatalogKind.TEXT_TEMPLATE, CatalogKind.TEXT_EFFECT, CatalogKind.CAPTION_STYLE) &&
                            (lower.isEmpty() ||
                                fuzzyMatch(it.title.lowercase(), lower) ||
                                it.category.lowercase().contains(lower) ||
                                it.kind.displayName.lowercase().contains(lower))
                    }.forEach { out.add(SpotlightEntry.CatalogHit(it, store.catalogRepo.isCached(it.id))) }
                }

                if (includeCommands) {
                    allCommands.filter {
                        lower.isEmpty() ||
                            fuzzyMatch(it.title.lowercase(), lower) ||
                            it.trigger.lowercase().contains(lower) ||
                            it.subtitle.lowercase().contains(lower)
                    }.forEach { out.add(it) }
                }
            }
        }
        out.take(24)
    }
    val elapsedMs = remember(results) {
        ((System.nanoTime() - searchStartNs) / 1_000_000f).coerceAtLeast(0.1f)
    }

    val effectiveScope = when {
        prefixMode == ">" -> SearchScope.COMMANDS
        else -> scope
    }

    val p = enterAnim.value.coerceIn(0f, 1f)
    val scrimColor = if (isDark) Color(0xFF06090D).copy(alpha = 0.80f * p) else Color(0xFFF0F4F8).copy(alpha = 0.86f * p)
    val cardSurface = if (isDark) Color(0xFF131922).copy(alpha = 0.96f) else Color.White.copy(alpha = 0.96f)
    val cleanHighlight = query.trim().removePrefix(">").removePrefix("#").trim()

    val activateEntry: (SpotlightEntry) -> Unit = { entry ->
        if (query.trim().length >= 2) {
            store.recordSearchQuery(query.trim())
        }
        when (entry) {
            is SpotlightEntry.ProjectHit -> {
                closeSpotlight()
                store.openProject(entry.project.id)
            }
            is SpotlightEntry.CatalogHit -> {
                closeSpotlight()
                val existing = store.projects.firstOrNull()
                if (existing != null) store.openProject(existing.id) else store.createProject(entry.item.title, store.defaultAspect, false)
                store.applyCatalogItem(entry.item)
            }
            is SpotlightEntry.CommandHit -> entry.action()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(scrimColor)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = closeSpotlight
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = { /* absorb clicks inside palette */ }
                )
        ) {
            // Morphing pill search input with Arc-style sweeping cyan rim glow
            val rimBrush = if (!store.scenario.reduceMotion) {
                val startX = 500f + 420f * cos(rimAngle)
                val startY = 40f + 60f * sin(rimAngle)
                Brush.linearGradient(
                    colors = listOf(
                        palette.accentPrimary,
                        palette.accentSoft,
                        palette.accentPrimary.copy(alpha = 0.18f),
                        palette.accentPrimary.copy(alpha = 0.65f)
                    ),
                    start = Offset(startX, startY),
                    end = Offset(1000f - startX, 80f - startY)
                )
            } else {
                SolidColor(palette.accentPrimary.copy(alpha = 0.65f))
            }

            val slideOffsetY = with(density) { (1f - p) * -14.dp.toPx() }
            Surface(
                color = cardSurface,
                shape = RoundedCornerShape(16.dp),
                shadowElevation = if (isDark) 16.dp else 10.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .graphicsLayer {
                        val s = 0.86f + 0.14f * p
                        scaleX = s
                        scaleY = s
                        translationY = slideOffsetY
                        alpha = p
                        transformOrigin = TransformOrigin(0.85f, 0.2f)
                    }
                    .border(width = 1.25.dp, brush = rimBrush, shape = RoundedCornerShape(16.dp))
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp)
                        .padding(horizontal = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.Search),
                        contentDescription = null,
                        tint = palette.accentPrimary,
                        modifier = Modifier.size(19.dp)
                    )
                    Spacer(Modifier.width(10.dp))
                    Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                        if (query.isEmpty()) {
                            Text(
                                text = "Search projects, FX, or type > command",
                                color = palette.textMuted,
                                fontSize = 14.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        BasicTextField(
                            value = query,
                            onValueChange = { query = it },
                            singleLine = true,
                            cursorBrush = SolidColor(palette.accentPrimary),
                            textStyle = TextStyle(
                                fontFamily = ClypraGoogleSansFlex,
                                fontSize = 14.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = palette.textPrimary
                            ),
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                            keyboardActions = KeyboardActions(
                                onSearch = {
                                    results.firstOrNull()?.let { activateEntry(it) }
                                }
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .focusRequester(focusRequester)
                        )
                    }
                    if (query.isNotEmpty()) {
                        Spacer(Modifier.width(6.dp))
                        Box(
                            modifier = Modifier
                                .size(24.dp)
                                .clip(CircleShape)
                                .background(palette.surfaceRaised)
                                .clickable {
                                    query = ""
                                    if (store.scenario.hapticsEnabled) {
                                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    }
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                painter = painterResource(ClypraIcons.Close),
                                contentDescription = "Clear search",
                                tint = palette.textMuted,
                                modifier = Modifier.size(13.dp)
                            )
                        }
                    }
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Cancel",
                        color = palette.accentPrimary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = closeSpotlight)
                            .padding(horizontal = 4.dp, vertical = 4.dp)
                    )
                }
            }

            Spacer(Modifier.height(10.dp))

            // Scope chips + dev match-timing badge
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .alpha(p)
                    .horizontalScroll(rememberScrollState()),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                SearchScope.entries.forEach { s ->
                    val active = effectiveScope == s
                    Surface(
                        color = if (active) palette.accentPrimary else cardSurface,
                        shape = RoundedCornerShape(ClypraRadius.pill),
                        border = BorderStroke(0.5.dp, if (active) palette.accentPrimary else hairline),
                        modifier = Modifier
                            .height(30.dp)
                            .clip(RoundedCornerShape(ClypraRadius.pill))
                            .clickable {
                                scope = s
                                if (prefixMode == ">" && s != SearchScope.COMMANDS) query = ""
                            }
                    ) {
                        Box(Modifier.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                            Text(
                                text = s.label,
                                color = if (active) palette.accentOnPrimary else palette.textPrimary.copy(alpha = 0.80f),
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium
                            )
                        }
                    }
                }
                Spacer(Modifier.width(4.dp))
                Text(
                    text = "${results.size} · ${String.format("%.1f", elapsedMs)}ms",
                    color = palette.textMuted,
                    style = TextStyle(
                        fontFamily = FontFamily.Monospace,
                        fontSize = 10.sp,
                        fontFeatureSettings = "tnum"
                    )
                )
            }

            Spacer(Modifier.height(10.dp))

            // Floating Frosted Results Surface
            Surface(
                color = cardSurface,
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(0.5.dp, hairline),
                shadowElevation = if (isDark) 14.dp else 8.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f, fill = false)
                    .graphicsLayer {
                        alpha = p
                        translationY = with(density) { (1f - p) * 18.dp.toPx() }
                    }
            ) {
                LazyColumn(
                    contentPadding = PaddingValues(vertical = 8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    // Initial empty query: Recent Searches + Trending / Dev Prefix Chips
                    if (query.isEmpty() && scope == SearchScope.ALL) {
                        if (store.recentSearches.isNotEmpty()) {
                            item("recent_header") {
                                SectionMiniHeader("RECENT SEARCHES")
                            }
                            item("recent_chips") {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState())
                                        .padding(horizontal = 12.dp, vertical = 4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    store.recentSearches.forEach { term ->
                                        QuickQueryChip(
                                            label = term,
                                            isHistory = true,
                                            hairline = hairline
                                        ) { query = term }
                                    }
                                }
                            }
                        }
                        item("quick_header") {
                            SectionMiniHeader("TRY & COMMANDS")
                        }
                        item("quick_chips") {
                            val chips = listOf("Glow", "Captions", "LUT", "9:16", ">theme", ">fps", "#missing")
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState())
                                    .padding(horizontal = 12.dp, vertical = 4.dp),
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                chips.forEach { chip ->
                                    QuickQueryChip(
                                        label = chip,
                                        isCommand = chip.startsWith(">") || chip.startsWith("#"),
                                        hairline = hairline
                                    ) { query = chip }
                                }
                            }
                        }
                        item("div_top") {
                            HorizontalDivider(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                thickness = 0.5.dp,
                                color = hairline
                            )
                        }
                    }

                    if (results.isEmpty()) {
                        item("empty") {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(vertical = 32.dp, horizontal = 20.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(
                                    painter = painterResource(ClypraIcons.Search),
                                    contentDescription = null,
                                    tint = palette.textMuted,
                                    modifier = Modifier.size(28.dp)
                                )
                                Text(
                                    text = "No matches for \"$query\"",
                                    color = palette.textPrimary,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    text = "Try >theme, >new 9:16, #missing, or a filter name.",
                                    color = palette.textMuted,
                                    fontSize = 12.sp
                                )
                            }
                        }
                    } else {
                        var lastSection = ""
                        results.forEachIndexed { idx, entry ->
                            if (entry.section != lastSection) {
                                lastSection = entry.section
                                val sectionTitle = entry.section
                                item("sec-$sectionTitle-$idx") {
                                    SectionMiniHeader(sectionTitle)
                                }
                            }
                            item(entry.key) {
                                SpotlightResultRow(
                                    entry = entry,
                                    highlightQuery = cleanHighlight,
                                    onClick = { activateEntry(entry) }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionMiniHeader(title: String) {
    val palette = LocalClypraPalette.current
    Text(
        text = title,
        color = palette.textMuted,
        fontSize = 10.sp,
        lineHeight = 14.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.8.sp,
        modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 4.dp)
    )
}

@Composable
private fun QuickQueryChip(
    label: String,
    isHistory: Boolean = false,
    isCommand: Boolean = false,
    hairline: Color,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (isCommand) palette.accentPrimary.copy(alpha = 0.12f) else palette.surfaceRaised,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(0.5.dp, if (isCommand) palette.accentPrimary.copy(alpha = 0.35f) else hairline),
        modifier = Modifier
            .height(30.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            if (isHistory) {
                Icon(
                    imageVector = Icons.Outlined.History,
                    contentDescription = null,
                    tint = palette.textMuted,
                    modifier = Modifier.size(13.dp)
                )
            }
            Text(
                text = label,
                color = if (isCommand) palette.accentPrimary else palette.textPrimary.copy(alpha = 0.88f),
                style = TextStyle(
                    fontFamily = if (isCommand) FontFamily.Monospace else ClypraGoogleSansFlex,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Medium
                )
            )
        }
    }
}

@Composable
private fun SpotlightResultRow(
    entry: SpotlightEntry,
    highlightQuery: String,
    onClick: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        when (entry) {
            is SpotlightEntry.ProjectHit -> {
                val base = entry.project.clips.firstOrNull()?.let { Color(it.colorSeedHex) } ?: palette.surfaceRaised
                Box(
                    modifier = Modifier
                        .size(width = 44.dp, height = 34.dp)
                        .clip(RoundedCornerShape(7.dp))
                        .background(
                            Brush.linearGradient(listOf(lerp(base, Color.White, 0.14f), lerp(base, Color.Black, 0.42f)))
                        ),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(ClypraIcons.Scissors),
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.9f),
                        modifier = Modifier.size(14.dp)
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = highlightMatch(entry.project.name, highlightQuery, palette.accentPrimary),
                        color = palette.textPrimary,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = "${entry.project.aspectRatio} · ${entry.durationLabel} · ${entry.project.updatedAtLabel}",
                            color = palette.textMuted,
                            fontSize = 11.sp,
                            maxLines = 1
                        )
                        if (entry.project.missingAssetCount > 0) {
                            Icon(
                                imageVector = Icons.Outlined.WarningAmber,
                                contentDescription = "Missing clip",
                                tint = palette.warning,
                                modifier = Modifier.size(12.dp)
                            )
                        }
                    }
                }
            }

            is SpotlightEntry.CatalogHit -> {
                val base = Color(entry.item.colorSeedHex)
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(9.dp))
                        .background(
                            Brush.linearGradient(listOf(lerp(base, Color.White, 0.16f), lerp(base, Color.Black, 0.35f)))
                        ),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(catalogIconRes(entry.item.kind)),
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(17.dp)
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        text = highlightMatch(entry.item.title, highlightQuery, palette.accentPrimary),
                        color = palette.textPrimary,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "${entry.item.kind.displayName} · ${entry.item.category}",
                        color = palette.textMuted,
                        fontSize = 11.sp,
                        maxLines = 1
                    )
                }
                Box(
                    modifier = Modifier
                        .background(palette.surfaceRaised, RoundedCornerShape(5.dp))
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = entry.item.revisionId,
                        color = if (entry.cached || entry.item.isBuiltIn) palette.success else palette.textMuted,
                        style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                    )
                }
            }

            is SpotlightEntry.CommandHit -> {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(9.dp))
                        .background(palette.accentPrimary.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(entry.iconRes),
                        contentDescription = null,
                        tint = palette.accentPrimary,
                        modifier = Modifier.size(17.dp)
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        text = highlightMatch(entry.title, highlightQuery, palette.accentPrimary),
                        color = palette.textPrimary,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = entry.subtitle,
                        color = palette.textMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Box(
                    modifier = Modifier
                        .background(palette.surfaceRaised, RoundedCornerShape(5.dp))
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = entry.trigger,
                        color = palette.accentPrimary,
                        style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                    )
                }
            }
        }
    }
}

@DrawableRes
private fun catalogIconRes(kind: CatalogKind): Int = when (kind) {
    CatalogKind.TEXT_TEMPLATE -> ClypraIcons.LaunchTemplates
    CatalogKind.TEXT_EFFECT -> ClypraIcons.TextTab
    CatalogKind.CAPTION_STYLE -> ClypraIcons.CaptionsTab
    CatalogKind.TEXT_ANIMATION, CatalogKind.MEDIA_ANIMATION -> ClypraIcons.Layers
    CatalogKind.STICKER -> ClypraIcons.StickersTab
    CatalogKind.FILTER -> ClypraIcons.FiltersTab
    CatalogKind.VIDEO_EFFECT -> ClypraIcons.EffectsTab
    CatalogKind.TRANSITION -> ClypraIcons.TransitionsTab
    CatalogKind.AUDIO -> ClypraIcons.AudioTab
    CatalogKind.STOCK_CLIP -> ClypraIcons.Video
}

private fun fuzzyMatch(haystack: String, needle: String): Boolean {
    if (needle.isEmpty()) return true
    if (haystack.contains(needle)) return true
    var i = 0
    for (ch in haystack) {
        if (ch == needle[i]) {
            i++
            if (i == needle.length) return true
        }
    }
    return false
}

private fun highlightMatch(text: String, query: String, highlightColor: Color): AnnotatedString {
    if (query.isBlank()) return AnnotatedString(text)
    val lowerText = text.lowercase()
    val lowerQuery = query.lowercase()
    val directIdx = lowerText.indexOf(lowerQuery)
    return buildAnnotatedString {
        append(text)
        if (directIdx >= 0) {
            addStyle(
                SpanStyle(color = highlightColor, fontWeight = FontWeight.Bold),
                start = directIdx,
                end = (directIdx + lowerQuery.length).coerceAtMost(text.length)
            )
        } else {
            var qIdx = 0
            for (i in lowerText.indices) {
                if (qIdx < lowerQuery.length && lowerText[i] == lowerQuery[qIdx]) {
                    addStyle(
                        SpanStyle(color = highlightColor, fontWeight = FontWeight.Bold),
                        start = i,
                        end = i + 1
                    )
                    qIdx++
                }
            }
        }
    }
}
