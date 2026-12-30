package com.clypra.mobile.prototype.ui.editor.sheets

import android.graphics.Bitmap
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.automirrored.rounded.FormatAlignLeft
import androidx.compose.material.icons.automirrored.rounded.FormatAlignRight
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowCircleDown
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.FormatAlignCenter
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.StarBorder
import androidx.compose.ui.platform.LocalContext
import com.clypra.mobile.prototype.engine.StudioTextEffectRenderer
import com.clypra.mobile.prototype.state.BundledTextFonts
import com.clypra.mobile.prototype.state.TextLibraryStore
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.clypra.mobile.prototype.model.TextEffectRenderSpec
import kotlinx.coroutines.launch
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.RemoteCatalogClient
import com.clypra.mobile.prototype.model.TextTemplateMeta
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private enum class TextStudioTab(val label: String) {
    TEXT("Text"), EFFECTS("Effects"), TEMPLATES("Templates")
}

@Composable
internal fun StyleChip(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val palette = LocalClypraPalette.current
    Surface(
        color = if (selected) palette.accentPrimary.copy(alpha = 0.18f) else palette.surfaceRaised,
        shape = RoundedCornerShape(ClypraRadius.sm),
        border = BorderStroke(1.dp, if (selected) palette.accentPrimary else palette.borderDefault),
        modifier = modifier.height(44.dp).clip(RoundedCornerShape(ClypraRadius.sm)).clickable(onClick = onClick)
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(label, color = if (selected) palette.accentPrimary else palette.textPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TextTemplatesSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val editingClip = store.selectedClip?.takeIf { it.kind == ClipKind.TEXT }

    val initialSpec = remember(editingClip?.id) {
        TextEffectRenderSpec.fromJsonString(editingClip?.textEffectSpecJson)
    }
    val initialTab = remember(editingClip?.id) {
        when {
            !editingClip?.textTemplateId.isNullOrBlank() -> TextStudioTab.TEMPLATES
            !editingClip?.textEffectSpecJson.isNullOrBlank() || editingClip?.textEffectStyle == "api-spec" -> TextStudioTab.EFFECTS
            store.preferredTextStudioTab == "effects" -> TextStudioTab.EFFECTS
            store.preferredTextStudioTab == "templates" -> TextStudioTab.TEMPLATES
            else -> TextStudioTab.TEXT
        }
    }
    var tab by remember(editingClip?.id) { mutableStateOf(initialTab) }
    LaunchedEffect(Unit) {
        if (store.preferredTextStudioTab != null) {
            store.preferredTextStudioTab = null
        }
    }
    var text by remember(editingClip?.id) { mutableStateOf(editingClip?.textContent.orEmpty()) }
    var subtitle by remember(editingClip?.id) { mutableStateOf(editingClip?.textSubtitle.orEmpty()) }
    var colorHex by remember(editingClip?.id) { mutableLongStateOf(editingClip?.textColorHex ?: 0xFFFFFFFF) }
    var bgEnabled by remember(editingClip?.id) { mutableStateOf(editingClip?.textBgEnabled ?: false) }
    var fontSize by remember(editingClip?.id) { mutableFloatStateOf(editingClip?.textFontSize ?: 22f) }
    var align by remember(editingClip?.id) { mutableStateOf(editingClip?.textAlign ?: "center") }
    var styleTuning by remember(editingClip?.id) {
        mutableStateOf(
            TextStyleTuningState(
                valign = editingClip?.textValign ?: "center",
                letterSpacing = editingClip?.textLetterSpacing ?: 0f,
                strokeWidth = editingClip?.textStrokeWidth ?: 0f,
                strokeColorHex = editingClip?.textStrokeColorHex ?: 0xFF000000,
                bgOpacity = editingClip?.textBgOpacity ?: 0.78f,
                bgRadius = editingClip?.textBgRadius ?: 8f,
                expanded = (editingClip?.textLetterSpacing ?: 0f) != 0f ||
                    (editingClip?.textStrokeWidth ?: 0f) > 0f ||
                    (editingClip?.textBgEnabled ?: false)
            )
        )
    }
    var effectStyle by remember(editingClip?.id) { mutableStateOf(editingClip?.textEffectStyle ?: "none") }
    var isUpper by remember(editingClip?.id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    LaunchedEffect(Unit) { TextLibraryStore.ensureLoaded(ctx) }
    var libScope by remember { mutableStateOf("all") }
    var searchQuery by remember { mutableStateOf("") }
    var selectedFont by remember(editingClip?.id) {
        mutableStateOf(TextLibraryStore.extractFontFromRawJson(initialSpec?.rawJson) ?: "Bangers")
    }
    var cacheSizeLabel by remember { mutableStateOf(TextLibraryStore.renderCacheSizeFormatted(ctx)) }
    val initialTplRaw = remember(editingClip?.id) { editingClip?.textTemplateSpecJson?.takeIf { it.isNotBlank() } }
    val initialTplMeta = remember(editingClip?.id) { TextTemplateMeta.parse(initialTplRaw) }
    val initialTplControls = remember(editingClip?.id) {
        val decoded = TextTemplateMeta.decodeControls(editingClip?.textTemplateControlsJson).toMutableMap()
        initialTplMeta?.controls?.forEach { c -> if (c.id !in decoded) decoded[c.id] = c.defaultValue }
        decoded.toMap()
    }
    var selectedEffectItem by remember(editingClip?.id) { mutableStateOf<CatalogItem?>(null) }
    var selectedEffectSpec by remember(editingClip?.id) { mutableStateOf(initialSpec) }
    var selectedTemplateItem by remember(editingClip?.id) { mutableStateOf<CatalogItem?>(null) }
    var selectedTemplateRawJson by remember(editingClip?.id) { mutableStateOf(initialTplRaw) }
    var selectedTemplateMeta by remember(editingClip?.id) { mutableStateOf(initialTplMeta) }
    var selectedTemplateControls by remember(editingClip?.id) { mutableStateOf(initialTplControls) }
    var isHydratingSpec by remember { mutableStateOf(false) }

    var fxCategory by remember { mutableStateOf("neon") }
    var tplCategory by remember { mutableStateOf("lower-third") }
    var fxItems by remember { mutableStateOf<List<CatalogItem>>(emptyList()) }
    var tplItems by remember { mutableStateOf<List<CatalogItem>>(emptyList()) }
    var isLoadingApi by remember { mutableStateOf(false) }

    val swatches = listOf(0xFFFFFFFF, 0xFF7CC4E8, 0xFFFBBF24, 0xFFF43F5E, 0xFF34D399, 0xFFC084FC, 0xFF0B0E12)
    val quickFx = listOf(
        Triple("none", "None", 0xFFFFFFFFL to null),
        Triple("outline", "White Outline", 0xFFFFFFFFL to null),
        Triple("outline-light", "Dark Outline", 0xFF111827L to null),
        Triple("shadow-hard", "Drop Shadow", 0xFFFFFFFFL to null),
        Triple("shadow-soft", "Soft Glow", 0xFFFFFFFFL to null),
        Triple("neon", "Neon", 0xFFE0F7FFL to null),
        Triple("gold", "Gold", 0xFFFCD34DL to null),
        Triple("retro", "Retro 3D", 0xFFFEF08AL to null),
        Triple("glitch", "Glitch", 0xFFFFFFFFL to null),
        Triple("cinema", "Cinema", 0xFFF8FAFCL to null),
        Triple("pill-dark", "Dark Pill", 0xFFFFFFFFL to 0xFF000000L),
        Triple("pill-yellow", "Caption Tag", 0xFF0B0E12L to 0xFFFACC15L)
    )

    LaunchedEffect(tab, fxCategory, tplCategory, store.scenario.isOnline) {
        if (tab == TextStudioTab.EFFECTS) {
            val cached = RemoteCatalogClient.loadTextCache(isTemplate = false, category = fxCategory)
            if (cached.isNotEmpty()) {
                fxItems = cached
                isLoadingApi = false
            } else {
                fxItems = emptyList()
                if (!store.scenario.isOnline) {
                    isLoadingApi = false
                    return@LaunchedEffect
                }
                isLoadingApi = true
            }
            if (!store.scenario.isOnline) return@LaunchedEffect
            val live = withContext(Dispatchers.IO) { RemoteCatalogClient.fetchTextCatalogBlocking(false, fxCategory) }
            if (!live.isNullOrEmpty()) fxItems = live
            isLoadingApi = false
        } else if (tab == TextStudioTab.TEMPLATES) {
            val cached = RemoteCatalogClient.loadTextCache(isTemplate = true, category = tplCategory)
            if (cached.isNotEmpty()) {
                tplItems = cached
                isLoadingApi = false
            } else {
                tplItems = emptyList()
                if (!store.scenario.isOnline) {
                    isLoadingApi = false
                    return@LaunchedEffect
                }
                isLoadingApi = true
            }
            if (!store.scenario.isOnline) return@LaunchedEffect
            val live = withContext(Dispatchers.IO) { RemoteCatalogClient.fetchTextCatalogBlocking(true, tplCategory) }
            if (!live.isNullOrEmpty()) tplItems = live
            isLoadingApi = false
        }
    }

    ModalBottomSheet(
        onDismissRequest = { store.activeSheet = EditorSheet.NONE },
        sheetState = sheetState,
        containerColor = if (isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() },
        modifier = Modifier.statusBarsPadding()
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Header
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (editingClip != null) "Edit Text" else "Text Studio",
                    color = palette.textPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                if (editingClip != null) {
                    Surface(
                        color = palette.accentPrimary.copy(alpha = 0.14f),
                        shape = CircleShape,
                        modifier = Modifier
                            .padding(end = 8.dp)
                            .clip(CircleShape)
                            .clickable { store.activeSheet = EditorSheet.ANIMATION }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Icon(Icons.Outlined.AutoAwesome, contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(13.dp))
                            Text("Animate", color = palette.accentPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(15.dp))
                }
            }

            // Segmented Tabs: Text | Effects | Templates
            Surface(
                color = if (isDark) palette.surfaceRaised else Color(0xFFF1F5F9),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth().height(36.dp)
            ) {
                Row(Modifier.fillMaxSize().padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    TextStudioTab.entries.forEach { t ->
                        val active = tab == t
                        Surface(
                            color = if (active) palette.textPrimary else Color.Transparent,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable { tab = t }
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    t.label,
                                    color = if (active) palette.bgCanvas else palette.textMuted,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
                                )
                            }
                        }
                    }
                }
            }

            // Always-visible Live Preview Stage across Text | Effects | Templates
            val liveRawForStage = selectedEffectSpec?.rawJson?.let { TextLibraryStore.overrideFontInRawJson(it, selectedFont) }
                ?.takeIf { selectedTemplateItem == null && tab != TextStudioTab.TEMPLATES }
            val liveTplRawForStage = selectedTemplateRawJson?.takeIf {
                it.isNotBlank() && (tab == TextStudioTab.TEMPLATES || selectedTemplateItem != null || !editingClip?.textTemplateSpecJson.isNullOrBlank())
            }
            LiveTextPreviewStage(
                text = if (isUpper || effectStyle == "cinema") text.uppercase(Locale.getDefault()) else text,
                subtitle = subtitle,
                colorHex = colorHex,
                bgEnabled = bgEnabled,
                fontSize = fontSize,
                align = align,
                effectStyle = effectStyle,
                isTemplate = selectedTemplateItem != null,
                stageLabel = when (tab) {
                    TextStudioTab.EFFECTS -> "EFFECT PREVIEW"
                    TextStudioTab.TEMPLATES -> "TEMPLATE PREVIEW"
                    TextStudioTab.TEXT -> "LIVE PREVIEW"
                },
                remoteItem = when (tab) {
                    TextStudioTab.EFFECTS -> selectedEffectItem
                    TextStudioTab.TEMPLATES -> selectedTemplateItem
                    TextStudioTab.TEXT -> null
                },
                liveRawJson = liveRawForStage,
                liveSampleText = selectedEffectSpec?.sampleText?.takeIf { it.isNotBlank() } ?: "CLYPRA",
                liveTemplateRawJson = liveTplRawForStage,
                liveTemplateControlsJson = TextTemplateMeta.encodeControls(selectedTemplateControls) ?: "{}",
                liveTemplateDurationSec = selectedTemplateMeta?.durationSec ?: 4.0,
                liveTemplateHeroSec = selectedTemplateMeta?.heroTimeSec ?: 1.0,
                isUpper = isUpper,
                badgeLabel = (if (tab == TextStudioTab.TEMPLATES) selectedTemplateItem?.title else null)
                    ?: (if (tab == TextStudioTab.EFFECTS) selectedEffectItem?.title else null)
                    ?: selectedTemplateItem?.title
                    ?: selectedEffectItem?.title
                    ?: editingClip?.name?.takeIf { !editingClip.textTemplateSpecJson.isNullOrBlank() || !editingClip.textEffectSpecJson.isNullOrBlank() }
                    ?: (quickFx.firstOrNull { it.first == effectStyle.lowercase() }?.second ?: "None")
            )

            when (tab) {
                TextStudioTab.TEXT -> {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                    // Text input + Aa/AA case toggle
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(40.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(palette.surfaceRaised)
                                .padding(horizontal = 12.dp),
                            contentAlignment = Alignment.CenterStart
                        ) {
                            if (text.isEmpty()) Text("Type title or label…", color = palette.textMuted, fontSize = 13.5.sp)
                            BasicTextField(
                                value = text,
                                onValueChange = { text = it },
                                singleLine = true,
                                textStyle = TextStyle(color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
                                cursorBrush = SolidColor(palette.accentPrimary),
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (isUpper) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised)
                                .border(
                                    width = if (isUpper) 1.dp else 0.dp,
                                    color = if (isUpper) palette.accentPrimary.copy(alpha = 0.55f) else Color.Transparent,
                                    shape = RoundedCornerShape(10.dp)
                                )
                                .clickable { isUpper = !isUpper },
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                if (isUpper) "AA" else "Aa",
                                color = if (isUpper) palette.accentPrimary else palette.textPrimary,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    if (selectedTemplateItem != null || subtitle.isNotEmpty()) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(36.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(palette.surfaceRaised)
                                .padding(horizontal = 12.dp),
                            contentAlignment = Alignment.CenterStart
                        ) {
                            if (subtitle.isEmpty()) Text("Subtitle (for lower third / card)", color = palette.textMuted, fontSize = 12.5.sp)
                            BasicTextField(
                                value = subtitle,
                                onValueChange = { subtitle = it },
                                singleLine = true,
                                textStyle = TextStyle(color = palette.textPrimary, fontSize = 13.sp),
                                cursorBrush = SolidColor(palette.accentPrimary),
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }

                    // Color swatches + Pill BG toggle
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                            modifier = Modifier.padding(vertical = 2.dp)
                        ) {
                            swatches.forEach { hex ->
                                val active = colorHex == hex
                                Box(
                                    modifier = Modifier.size(28.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(24.dp)
                                            .scale(if (active) 1.04f else 1f)
                                            .clip(CircleShape)
                                            .background(Color(hex))
                                            .border(if (active) 1.75.dp else 0.75.dp, if (active) palette.accentPrimary else Color.White.copy(alpha = 0.28f), CircleShape)
                                            .clickable { colorHex = hex }
                                    )
                                }
                            }
                        }
                        Spacer(Modifier.weight(1f))
                        Box(
                            modifier = Modifier
                                .height(28.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (bgEnabled) palette.accentPrimary else palette.surfaceRaised)
                                .clickable { bgEnabled = !bgEnabled }
                                .padding(horizontal = 10.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text("Pill BG", color = if (bgEnabled) palette.accentOnPrimary else palette.textPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    // Size slider + align
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Size", color = palette.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        Slider(
                            value = fontSize,
                            onValueChange = { fontSize = it },
                            valueRange = 14f..40f,
                            colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent),
                            modifier = Modifier.weight(1f).height(26.dp)
                        )
                        Text("${fontSize.toInt()}pt", color = palette.textMuted, fontSize = 11.sp, modifier = Modifier.width(34.dp))
                        Row(
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).background(palette.surfaceRaised).padding(2.dp),
                            horizontalArrangement = Arrangement.spacedBy(2.dp)
                        ) {
                            listOf("left" to Icons.AutoMirrored.Rounded.FormatAlignLeft, "center" to Icons.Rounded.FormatAlignCenter, "right" to Icons.AutoMirrored.Rounded.FormatAlignRight).forEach { (id, icon) ->
                                val on = align == id
                                Box(
                                    modifier = Modifier
                                        .size(26.dp)
                                        .clip(RoundedCornerShape(6.dp))
                                        .background(if (on) palette.accentPrimary.copy(alpha = 0.16f) else Color.Transparent)
                                        .clickable { align = id },
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(icon, contentDescription = id, tint = if (on) palette.accentPrimary else palette.textMuted, modifier = Modifier.size(14.dp))
                                }
                            }
                        }
                    }

                    // 21 Bundled Local Fonts (exact desktop BUNDLED_FONT_ASSETS, 0ms offline)
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        BundledTextFonts.families.forEach { fam ->
                            val on = selectedFont == fam
                            Surface(
                                color = if (on) palette.accentPrimary else palette.surfaceRaised,
                                shape = RoundedCornerShape(999.dp),
                                modifier = Modifier.height(26.dp).clip(RoundedCornerShape(999.dp)).clickable { selectedFont = fam }
                            ) {
                                Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                                    Text(
                                        fam,
                                        color = if (on) palette.accentOnPrimary else palette.textPrimary,
                                        fontSize = 10.5.sp,
                                        fontWeight = if (on) FontWeight.Bold else FontWeight.Medium,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }

                    // Expandable Desktop Style Properties (Spacing, Stroke, BG Opacity/Radius, Vertical Align)
                    TextStyleTuningSection(
                        state = styleTuning,
                        bgEnabled = bgEnabled,
                        onChange = { styleTuning = it }
                    )

                    // Desktop-parity Preset Style 6x2 Visual "Aa" Gallery
                    Column(verticalArrangement = Arrangement.spacedBy(7.dp), modifier = Modifier.padding(top = 2.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "PRESET STYLE",
                                color = palette.textMuted,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                letterSpacing = 0.8.sp,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                "${quickFx.size} built-in",
                                color = palette.accentPrimary,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        quickFx.chunked(6).forEach { rowItems ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                rowItems.forEach { (id, _, stylePair) ->
                                    val (fgHex, pillHex) = stylePair
                                    val active = effectStyle == id && selectedTemplateItem == null
                                    val isDarkSwatch = id != "none" && pillHex == null && id != "outline-light"
                                    val tileShape = RoundedCornerShape(9.dp)
                                    Box(
                                        modifier = Modifier
                                            .weight(1f)
                                            .aspectRatio(1f)
                                            .clip(tileShape)
                                            .background(
                                                when {
                                                    isDarkSwatch && active -> Color(0xFF162936)
                                                    isDarkSwatch -> Color(0xFF141B24)
                                                    active -> palette.accentPrimary.copy(alpha = 0.14f)
                                                    else -> palette.surfaceRaised
                                                }
                                            )
                                            .border(
                                                width = if (active) 1.8.dp else 0.75.dp,
                                                color = if (active) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.65f),
                                                shape = tileShape
                                            )
                                            .clickable {
                                                selectedTemplateItem = null
                                                selectedEffectItem = null
                                                effectStyle = id
                                                if (id == "none") {
                                                    colorHex = 0xFFFFFFFF
                                                    bgEnabled = false
                                                } else {
                                                    colorHex = fgHex
                                                    bgEnabled = pillHex != null
                                                }
                                            },
                                        contentAlignment = Alignment.Center
                                    ) {
                                        if (id == "none") {
                                            Icon(
                                                imageVector = Icons.Rounded.Block,
                                                contentDescription = "None",
                                                tint = palette.textMuted,
                                                modifier = Modifier.size(16.dp)
                                            )
                                        } else {
                                            StyledGlyphSample(id, fgHex, pillHex)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    }
                }

                TextStudioTab.EFFECTS -> {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                    val visibleFx = filterTextCatalog(fxItems, isTemplate = false, libScope = libScope, query = searchQuery)
                    LibraryScopeAndSearchBar(
                        libScope = libScope,
                        onScopeChange = { libScope = it },
                        searchQuery = searchQuery,
                        onQueryChange = { searchQuery = it },
                        isTemplate = false,
                        savedCount = TextLibraryStore.saved.count { !it.isTemplate },
                        cacheSizeLabel = cacheSizeLabel,
                        onClearCache = {
                            TextLibraryStore.clearRenderCache(ctx)
                            cacheSizeLabel = TextLibraryStore.renderCacheSizeFormatted(ctx)
                            store.showToast("Cleared PNG cache")
                        }
                    )
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RemoteCatalogClient.textEffectCategories.forEach { (id, lbl) ->
                            val active = fxCategory == id
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                shape = RoundedCornerShape(999.dp),
                                modifier = Modifier.height(26.dp).clip(RoundedCornerShape(999.dp)).clickable { libScope = "all"; fxCategory = id }
                            ) {
                                Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                                    Text(lbl, color = if (active) palette.accentPrimary else palette.textMuted, fontSize = 11.sp, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium)
                                }
                            }
                        }
                    }
                    if (isLoadingApi && fxItems.isEmpty() && libScope == "all") {
                        TextCardGridSkeleton()
                    } else if (visibleFx.isEmpty()) {
                        Box(Modifier.fillMaxWidth().height(180.dp), contentAlignment = Alignment.Center) {
                            Text(if (libScope == "saved") "Tap ★ on any effect to save it offline." else "No matching effects in $libScope.", color = palette.textMuted, fontSize = 12.sp)
                        }
                    } else {
                        LazyVerticalGrid(
                            columns = GridCells.Fixed(3),
                            modifier = Modifier.fillMaxWidth().height(180.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            items(visibleFx, key = { it.id }) { item ->
                                val on = selectedEffectItem?.id == item.id
                                DesktopCatalogCard(
                                    item = item,
                                    selected = on,
                                    isTemplate = false,
                                    isSaved = TextLibraryStore.isSaved(item.id),
                                    isOffline = TextLibraryStore.isOffline(item.id),
                                    onToggleSave = {
                                        val cat = fxCategory
                                        scope.launch {
                                            val raw = TextLibraryStore.rawJsonFor(item.id)
                                                ?: (if (selectedEffectItem?.id == item.id) selectedEffectSpec?.rawJson else null)
                                                ?: withContext(Dispatchers.IO) { RemoteCatalogClient.fetchTextEffectSpecBlocking(cat, item.id, item.revisionId)?.rawJson }
                                            TextLibraryStore.toggleSaved(ctx, item, isTemplate = false, category = cat, rawJson = raw, customFont = selectedFont, customColor = colorHex)
                                        }
                                    },
                                    onSelect = {
                                        selectedEffectItem = item
                                        selectedEffectSpec = null
                                        selectedTemplateItem = null
                                        effectStyle = mapCategoryToLocalEffect(fxCategory)
                                        val cat = fxCategory
                                        val cachedRaw = TextLibraryStore.rawJsonFor(item.id)
                                        if (cachedRaw != null) {
                                            selectedEffectSpec = TextEffectRenderSpec(rawJson = cachedRaw)
                                            TextLibraryStore.recordRecent(ctx, item, isTemplate = false, category = cat, rawJson = cachedRaw)
                                            return@DesktopCatalogCard
                                        }
                                        scope.launch {
                                            val spec = withContext(Dispatchers.IO) {
                                                RemoteCatalogClient.fetchTextEffectSpecBlocking(cat, item.id, item.revisionId)
                                            }
                                            if (spec != null) {
                                                if (selectedEffectItem?.id == item.id) {
                                                    selectedEffectSpec = spec
                                                    colorHex = spec.gradientStartHex ?: spec.fillHex
                                                    // Non-destructive swap: only fill sampleText when adding a fresh clip
                                                    if (editingClip == null && text.isBlank() && spec.sampleText.isNotBlank()) {
                                                        text = spec.sampleText
                                                    }
                                                }
                                                TextLibraryStore.recordRecent(ctx, item, isTemplate = false, category = cat, rawJson = spec.rawJson)
                                            }
                                        }
                                    },
                                    onQuickAdd = {
                                        val cat = fxCategory
                                        scope.launch {
                                            val savedRaw = TextLibraryStore.rawJsonFor(item.id)
                                            val baseSpec = (if (selectedEffectItem?.id == item.id) selectedEffectSpec else null)
                                                ?: savedRaw?.let { TextEffectRenderSpec(rawJson = it) }
                                                ?: withContext(Dispatchers.IO) {
                                                    RemoteCatalogClient.fetchTextEffectSpecBlocking(cat, item.id, item.revisionId)
                                                }
                                            val finalRaw = baseSpec?.rawJson?.let { TextLibraryStore.overrideFontInRawJson(it, selectedFont) }
                                            val spec = baseSpec?.copy(rawJson = finalRaw)
                                            TextLibraryStore.recordRecent(ctx, item, isTemplate = false, category = cat, rawJson = finalRaw)
                                            val typed = text.trim()
                                            val fallback = spec?.sampleText?.takeIf { it.isNotBlank() } ?: item.title
                                            val finalText = typed.ifEmpty { fallback }
                                            store.upsertStyledTextClip(
                                                editingClipId = editingClip?.id,
                                                text = finalText,
                                                subtitle = "",
                                                styleLabel = item.title,
                                                colorHex = spec?.gradientStartHex ?: spec?.fillHex ?: colorHex,
                                                bgEnabled = spec?.panelEnabled ?: false,
                                                fontSize = fontSize,
                                                align = align,
                                                effectStyle = if (spec != null) "api-spec" else mapCategoryToLocalEffect(cat),
                                                templateId = null,
                                                textEffectSpecJson = spec?.toJsonString(),
                                                revisionId = item.revisionId,
                                                contentHash = item.contentHash
                                            )
                                        }
                                    }
                                )
                            }
                        }
                    }
                    }
                }

                TextStudioTab.TEMPLATES -> {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f, fill = false)
                            .verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                    val visibleTpl = filterTextCatalog(tplItems, isTemplate = true, libScope = libScope, query = searchQuery)
                    LibraryScopeAndSearchBar(
                        libScope = libScope,
                        onScopeChange = { libScope = it },
                        searchQuery = searchQuery,
                        onQueryChange = { searchQuery = it },
                        isTemplate = true,
                        savedCount = TextLibraryStore.saved.count { it.isTemplate },
                        cacheSizeLabel = cacheSizeLabel,
                        onClearCache = {
                            TextLibraryStore.clearRenderCache(ctx)
                            cacheSizeLabel = TextLibraryStore.renderCacheSizeFormatted(ctx)
                            store.showToast("Cleared PNG cache")
                        }
                    )
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RemoteCatalogClient.textTemplateCategories.forEach { (id, lbl) ->
                            val active = tplCategory == id
                            Surface(
                                color = if (active) palette.accentPrimary.copy(alpha = 0.16f) else palette.surfaceRaised,
                                shape = RoundedCornerShape(999.dp),
                                modifier = Modifier.height(26.dp).clip(RoundedCornerShape(999.dp)).clickable { libScope = "all"; tplCategory = id }
                            ) {
                                Box(Modifier.padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                                    Text(lbl, color = if (active) palette.accentPrimary else palette.textMuted, fontSize = 11.sp, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium)
                                }
                            }
                        }
                    }
                    selectedTemplateMeta?.takeIf { it.controls.isNotEmpty() }?.let { meta ->
                        TemplateControlsEditor(
                            meta = meta,
                            values = selectedTemplateControls,
                            onValueChange = { id, value ->
                                selectedTemplateControls = selectedTemplateControls + (id to value)
                            }
                        )
                    }
                    if (isLoadingApi && tplItems.isEmpty() && libScope == "all") {
                        TextCardGridSkeleton()
                    } else if (visibleTpl.isEmpty()) {
                        Box(Modifier.fillMaxWidth().height(180.dp), contentAlignment = Alignment.Center) {
                            Text(if (libScope == "saved") "Tap ★ on any template to save it offline." else "No matching templates in $libScope.", color = palette.textMuted, fontSize = 12.sp)
                        }
                    } else {
                        LazyVerticalGrid(
                            columns = GridCells.Fixed(3),
                            modifier = Modifier.fillMaxWidth().height(180.dp),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            items(visibleTpl, key = { it.id }) { item ->
                                val on = selectedTemplateItem?.id == item.id
                                DesktopCatalogCard(
                                    item = item,
                                    selected = on,
                                    isTemplate = true,
                                    isSaved = TextLibraryStore.isSaved(item.id),
                                    isOffline = TextLibraryStore.isOffline(item.id),
                                    onToggleSave = {
                                        val pinnedRaw = (if (on) selectedTemplateRawJson else null) ?: TextLibraryStore.rawJsonFor(item.id)
                                        TextLibraryStore.toggleSaved(ctx, item, isTemplate = true, category = tplCategory, rawJson = pinnedRaw, customFont = selectedFont, customColor = colorHex)
                                    },
                                    onSelect = {
                                        selectedTemplateItem = item
                                        selectedEffectItem = null
                                        selectedEffectSpec = null
                                        effectStyle = "none"
                                        scope.launch {
                                            isHydratingSpec = true
                                            val rawTpl = TextLibraryStore.rawJsonFor(item.id)?.takeIf { TextTemplateMeta.parse(it) != null }
                                                ?: withContext(Dispatchers.IO) {
                                                    RemoteCatalogClient.fetchTextTemplateSpecBlocking(tplCategory, item.id, item.revisionId)
                                                }
                                            isHydratingSpec = false
                                            selectedTemplateRawJson = rawTpl
                                            val meta = TextTemplateMeta.parse(rawTpl)
                                            selectedTemplateMeta = meta
                                            if (meta != null) {
                                                selectedTemplateControls = meta.controls.associate { it.id to it.defaultValue }
                                                meta.controls.firstOrNull { it.type == "text" }?.let { text = it.defaultValue }
                                                meta.controls.filter { it.type == "text" }.getOrNull(1)?.let { subtitle = it.defaultValue }
                                            }
                                            TextLibraryStore.recordRecent(ctx, item, isTemplate = true, category = tplCategory, rawJson = rawTpl)
                                        }
                                    },
                                    onQuickAdd = {
                                        scope.launch {
                                            isHydratingSpec = true
                                            val rawTpl = TextLibraryStore.rawJsonFor(item.id)?.takeIf { TextTemplateMeta.parse(it) != null }
                                                ?: withContext(Dispatchers.IO) {
                                                    RemoteCatalogClient.fetchTextTemplateSpecBlocking(tplCategory, item.id, item.revisionId)
                                                }
                                            isHydratingSpec = false
                                            val meta = TextTemplateMeta.parse(rawTpl)
                                            val defaults = meta?.controls?.associate { it.id to it.defaultValue }.orEmpty()
                                            val ctrlJson = TextTemplateMeta.encodeControls(defaults)
                                            val headline = meta?.controls?.firstOrNull { it.type == "text" }?.defaultValue
                                                ?: text.trim().ifEmpty { item.title }
                                            val sub = meta?.controls?.filter { it.type == "text" }?.getOrNull(1)?.defaultValue ?: item.category
                                            TextLibraryStore.recordRecent(ctx, item, isTemplate = true, category = tplCategory, rawJson = rawTpl)
                                            store.upsertStyledTextClip(
                                                editingClipId = editingClip?.id,
                                                text = headline,
                                                subtitle = sub,
                                                styleLabel = item.title,
                                                colorHex = colorHex,
                                                bgEnabled = bgEnabled,
                                                fontSize = fontSize,
                                                align = align,
                                                effectStyle = "none",
                                                templateId = item.id,
                                                textTemplateSpecJson = rawTpl,
                                                textTemplateControlsJson = ctrlJson,
                                                revisionId = item.revisionId,
                                                contentHash = item.contentHash,
                                                durationSecOverride = if (editingClip == null) meta?.durationSec else null
                                            )
                                        }
                                    }
                                )
                            }
                        }
                    }
                    }
                }
            }

            // Footer
            Box(Modifier.fillMaxWidth().padding(top = 4.dp).height(0.75.dp).background(palette.textMuted.opacity(0.14f)))
            Row(Modifier.fillMaxWidth().padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Reset",
                    color = palette.textMuted,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable {
                        effectStyle = "none"
                        colorHex = 0xFFFFFFFF
                        bgEnabled = false
                        fontSize = 22f
                        align = "center"
                        isUpper = false
                        selectedEffectItem = null
                        selectedEffectSpec = null
                        selectedTemplateItem = null
                        selectedTemplateRawJson = null
                        selectedTemplateMeta = null
                        selectedTemplateControls = emptyMap()
                    }.padding(horizontal = 10.dp, vertical = 8.dp)
                )
                Spacer(Modifier.weight(1f))
                Button(
                    shape = RoundedCornerShape(10.dp),
                    elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                    modifier = Modifier.height(40.dp),
                    onClick = {
                        val fx = selectedEffectItem
                        if (fx != null && selectedTemplateItem == null) {
                            scope.launch {
                                isHydratingSpec = true
                                val baseSpec = selectedEffectSpec ?: TextLibraryStore.rawJsonFor(fx.id)?.let { TextEffectRenderSpec(rawJson = it) } ?: withContext(Dispatchers.IO) {
                                    RemoteCatalogClient.fetchTextEffectSpecBlocking(fxCategory, fx.id, fx.revisionId)
                                }
                                isHydratingSpec = false
                                val finalRaw = baseSpec?.rawJson?.let { TextLibraryStore.overrideFontInRawJson(it, selectedFont) }
                                val spec = baseSpec?.copy(rawJson = finalRaw)
                                TextLibraryStore.recordRecent(ctx, fx, isTemplate = false, category = fxCategory, rawJson = finalRaw)
                                val typed = text.trim()
                                val fallback = spec?.sampleText?.takeIf { it.isNotBlank() } ?: fx.title
                                val rawText = typed.ifEmpty { fallback }
                                val finalText = if (isUpper || effectStyle == "cinema") rawText.uppercase(Locale.getDefault()) else rawText
                                store.upsertStyledTextClip(
                                    editingClipId = editingClip?.id,
                                    text = finalText,
                                    subtitle = "",
                                    styleLabel = fx.title,
                                    colorHex = spec?.gradientStartHex ?: spec?.fillHex ?: colorHex,
                                    bgEnabled = spec?.panelEnabled ?: false,
                                    fontSize = fontSize,
                                    align = align,
                                    effectStyle = if (spec != null) "api-spec" else effectStyle,
                                    templateId = null,
                                    textEffectSpecJson = spec?.toJsonString(),
                                    revisionId = fx.revisionId,
                                    contentHash = fx.contentHash
                                )
                            }
                            return@Button
                        }
                        // Preserve existing API effect spec when editing copy/font on a reopened effect clip.
                        val existingSpec = selectedEffectSpec
                        if (existingSpec != null && selectedTemplateItem == null && editingClip != null) {
                            val finalRaw = existingSpec.rawJson?.let { TextLibraryStore.overrideFontInRawJson(it, selectedFont) }
                            val updatedSpec = existingSpec.copy(rawJson = finalRaw)
                            val typed = text.trim()
                            val fallback = updatedSpec.sampleText.takeIf { it.isNotBlank() } ?: editingClip.textContent
                            val rawText = typed.ifEmpty { fallback }
                            val finalText = if (isUpper || effectStyle == "cinema") rawText.uppercase(Locale.getDefault()) else rawText
                            store.upsertStyledTextClip(
                                editingClipId = editingClip.id,
                                text = finalText,
                                subtitle = "",
                                styleLabel = editingClip.name,
                                colorHex = updatedSpec.gradientStartHex ?: updatedSpec.fillHex,
                                bgEnabled = updatedSpec.panelEnabled,
                                fontSize = fontSize,
                                align = align,
                                effectStyle = "api-spec",
                                templateId = null,
                                textEffectSpecJson = updatedSpec.toJsonString(),
                                revisionId = editingClip.catalogRevisionId,
                                contentHash = editingClip.catalogContentHash
                            )
                            return@Button
                        }
                        val existingTplId = editingClip?.textTemplateId?.takeIf { it.isNotBlank() }
                        val effectiveTplId = selectedTemplateItem?.id ?: existingTplId
                        if (effectiveTplId != null) {
                            scope.launch {
                                isHydratingSpec = true
                                val selItem = selectedTemplateItem
                                val rawTpl = selectedTemplateRawJson?.takeIf { it.isNotBlank() }
                                    ?: if (selItem != null) {
                                        TextLibraryStore.rawJsonFor(selItem.id)?.takeIf { TextTemplateMeta.parse(it) != null }
                                            ?: withContext(Dispatchers.IO) {
                                                RemoteCatalogClient.fetchTextTemplateSpecBlocking(tplCategory, selItem.id, selItem.revisionId)
                                            }
                                    } else editingClip?.textTemplateSpecJson
                                isHydratingSpec = false
                                val meta = TextTemplateMeta.parse(rawTpl)
                                val merged = selectedTemplateControls.toMutableMap()
                                meta?.controls?.forEach { c -> if (c.id !in merged) merged[c.id] = c.defaultValue }
                                val ctrlJson = TextTemplateMeta.encodeControls(merged)
                                val firstTxt = meta?.controls?.firstOrNull { it.type == "text" }?.let { merged[it.id] }?.takeIf { it.isNotBlank() }
                                val rawHeadline = firstTxt ?: text.trim().ifEmpty { selItem?.title ?: editingClip?.textContent ?: "Template" }
                                val subTxt = meta?.controls?.filter { it.type == "text" }?.getOrNull(1)?.let { merged[it.id] } ?: subtitle
                                if (selItem != null) {
                                    TextLibraryStore.recordRecent(ctx, selItem, isTemplate = true, category = tplCategory, rawJson = rawTpl)
                                }
                                store.upsertStyledTextClip(
                                    editingClipId = editingClip?.id,
                                    text = rawHeadline,
                                    subtitle = subTxt,
                                    styleLabel = selItem?.title ?: editingClip?.name ?: "Template",
                                    colorHex = colorHex,
                                    bgEnabled = bgEnabled,
                                    fontSize = fontSize,
                                    align = align,
                                    effectStyle = "none",
                                    templateId = effectiveTplId,
                                    textTemplateSpecJson = rawTpl,
                                    textTemplateControlsJson = ctrlJson,
                                    textEffectSpecJson = null,
                                    revisionId = selItem?.revisionId ?: editingClip?.catalogRevisionId,
                                    contentHash = selItem?.contentHash ?: editingClip?.catalogContentHash,
                                    durationSecOverride = if (editingClip == null) meta?.durationSec else null
                                )
                            }
                            return@Button
                        }
                        val rawText = text.trim().ifEmpty { editingClip?.textContent ?: "Your Title" }
                        val finalText = if (isUpper || effectStyle == "cinema") rawText.uppercase(Locale.getDefault()) else rawText
                        val styleLbl = quickFx.firstOrNull { it.first == effectStyle }?.second ?: "Plain"
                        store.upsertStyledTextClip(
                            editingClipId = editingClip?.id,
                            text = finalText,
                            subtitle = "",
                            styleLabel = styleLbl,
                            colorHex = colorHex,
                            bgEnabled = bgEnabled,
                            fontSize = fontSize,
                            align = align,
                            valign = styleTuning.valign,
                            letterSpacing = styleTuning.letterSpacing,
                            strokeWidth = styleTuning.strokeWidth,
                            strokeColorHex = styleTuning.strokeColorHex,
                            bgOpacity = styleTuning.bgOpacity,
                            bgRadius = styleTuning.bgRadius,
                            effectStyle = effectStyle,
                            templateId = null,
                            textEffectSpecJson = null,
                            revisionId = editingClip?.catalogRevisionId,
                            contentHash = editingClip?.catalogContentHash
                        )
                    }
                ) {
                    Text(
                        if (isHydratingSpec) "Loading..." else if (editingClip != null) "Save Changes" else if (selectedTemplateItem != null) "Add Template" else "Add to Timeline",
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
        }
    }
}

private fun Color.opacity(alpha: Float): Color = this.copy(alpha = alpha)

private data class TextStyleTuningState(
    val valign: String = "center",
    val letterSpacing: Float = 0f,
    val strokeWidth: Float = 0f,
    val strokeColorHex: Long = 0xFF000000,
    val bgOpacity: Float = 0.78f,
    val bgRadius: Float = 8f,
    val expanded: Boolean = false
)

@Composable
private fun TextStyleTuningSection(
    state: TextStyleTuningState,
    bgEnabled: Boolean,
    onChange: (TextStyleTuningState) -> Unit
) {
    val palette = LocalClypraPalette.current
    val showMoreStyle = state.expanded
    val letterSpacing = state.letterSpacing
    val strokeWidth = state.strokeWidth
    val strokeColorHex = state.strokeColorHex
    val bgOpacity = state.bgOpacity
    val bgRadius = state.bgRadius
    val valign = state.valign
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Row(
            Modifier.fillMaxWidth().clickable { onChange(state.copy(expanded = !state.expanded)) },
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                "STYLE & OUTLINE",
                color = palette.textMuted,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.8.sp,
                modifier = Modifier.weight(1f)
            )
            Text(
                if (showMoreStyle) "Hide" else "Spacing · Stroke · BG",
                color = palette.accentPrimary,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
        if (showMoreStyle) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.surfaceRaised)
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Track", color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(44.dp))
                    Slider(
                        value = letterSpacing,
                        onValueChange = { onChange(state.copy(letterSpacing = it)) },
                        valueRange = -2f..12f,
                        colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent),
                        modifier = Modifier.weight(1f).height(24.dp)
                    )
                    Text(String.format(Locale.US, "%.1f", letterSpacing), color = palette.textMuted, fontSize = 10.5.sp, modifier = Modifier.width(34.dp), textAlign = TextAlign.End)
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Stroke", color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(44.dp))
                    Slider(
                        value = strokeWidth,
                        onValueChange = { onChange(state.copy(strokeWidth = it)) },
                        valueRange = 0f..8f,
                        colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent),
                        modifier = Modifier.weight(1f).height(24.dp)
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        listOf(0xFF000000L, 0xFFFFFFFFL, 0xFF7CC4E8L, 0xFFF43F5EL).forEach { sh ->
                            val sel = strokeColorHex == sh
                            Box(
                                modifier = Modifier
                                    .size(16.dp)
                                    .clip(CircleShape)
                                    .background(Color(sh))
                                    .border(if (sel) 1.8.dp else 0.75.dp, if (sel) palette.accentPrimary else Color.White.copy(alpha = 0.3f), CircleShape)
                                    .clickable { onChange(state.copy(strokeColorHex = sh)) }
                            )
                        }
                    }
                }
                if (bgEnabled) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("BG α", color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(44.dp))
                        Slider(
                            value = bgOpacity,
                            onValueChange = { onChange(state.copy(bgOpacity = it)) },
                            valueRange = 0.1f..1f,
                            colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent),
                            modifier = Modifier.weight(1f).height(24.dp)
                        )
                        Text("${(bgOpacity * 100).toInt()}%", color = palette.textMuted, fontSize = 10.5.sp, modifier = Modifier.width(34.dp), textAlign = TextAlign.End)
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Radius", color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(44.dp))
                        Slider(
                            value = bgRadius,
                            onValueChange = { onChange(state.copy(bgRadius = it)) },
                            valueRange = 0f..24f,
                            colors = SliderDefaults.colors(thumbColor = palette.accentPrimary, activeTrackColor = palette.accentPrimary, inactiveTrackColor = palette.borderDefault, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent),
                            modifier = Modifier.weight(1f).height(24.dp)
                        )
                        Text("${bgRadius.toInt()}", color = palette.textMuted, fontSize = 10.5.sp, modifier = Modifier.width(34.dp), textAlign = TextAlign.End)
                    }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("V-Align", color = palette.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(44.dp))
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        listOf("top" to "Top", "center" to "Mid", "bottom" to "Bot").forEach { (vid, lbl) ->
                            val on = valign == vid
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(26.dp)
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(if (on) palette.accentPrimary.copy(alpha = 0.16f) else palette.bgCanvas.copy(alpha = 0.5f))
                                    .clickable { onChange(state.copy(valign = vid)) },
                                contentAlignment = Alignment.Center
                            ) {
                                Text(lbl, color = if (on) palette.accentPrimary else palette.textMuted, fontSize = 11.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TemplateControlsEditor(
    meta: TextTemplateMeta,
    values: Map<String, String>,
    onValueChange: (String, String) -> Unit
) {
    val palette = LocalClypraPalette.current
    val textCtrls = meta.controls.filter { it.type == "text" }
    val colorCtrls = meta.controls.filter { it.type == "color" }
    val swatches = listOf("#FFFFFF" to 0xFFFFFFFFL, "#00E5FF" to 0xFF00E5FFL, "#FACC15" to 0xFFFACC15L, "#F43F5E" to 0xFFF43F5EL, "#34D399" to 0xFF34D399L)

    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        textCtrls.take(3).forEach { ctrl ->
            val current = values[ctrl.id] ?: ctrl.defaultValue
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    ctrl.label,
                    color = palette.textMuted,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.width(68.dp)
                )
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(30.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(palette.surfaceRaised)
                        .padding(horizontal = 10.dp),
                    contentAlignment = Alignment.CenterStart
                ) {
                    if (current.isEmpty()) {
                        Text(ctrl.defaultValue, color = palette.textMuted.copy(alpha = 0.55f), fontSize = 11.5.sp, maxLines = 1)
                    }
                    BasicTextField(
                        value = current,
                        onValueChange = { onValueChange(ctrl.id, it) },
                        singleLine = true,
                        textStyle = TextStyle(color = palette.textPrimary, fontSize = 11.5.sp, fontWeight = FontWeight.Medium),
                        cursorBrush = SolidColor(palette.accentPrimary),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }
        if (colorCtrls.isNotEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                colorCtrls.take(3).forEach { ctrl ->
                    val current = (values[ctrl.id] ?: ctrl.defaultValue).uppercase(Locale.US)
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(palette.surfaceRaised)
                            .padding(horizontal = 7.dp, vertical = 4.dp)
                    ) {
                        Text(ctrl.label, color = palette.textMuted, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
                        swatches.forEach { (cleanHex, colLong) ->
                            val active = current == cleanHex.uppercase(Locale.US)
                            Box(
                                modifier = Modifier
                                    .size(18.dp)
                                    .clip(CircleShape)
                                    .background(Color(colLong))
                                    .border(if (active) 1.8.dp else 0.7.dp, if (active) palette.accentPrimary else Color.White.copy(alpha = 0.28f), CircleShape)
                                    .clickable { onValueChange(ctrl.id, cleanHex) }
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Live looping animated preview for `@clypra-studio/engine` text templates inside Text Studio. */
@Composable
private fun StageEngineTemplatePreview(
    rawJson: String,
    controlsJson: String,
    durationSec: Double,
    heroTimeSec: Double,
    accent: Color
) {
    val ctx = LocalContext.current
    val dur = durationSec.coerceAtLeast(0.5)
    val key = remember(rawJson, controlsJson) { "${rawJson.hashCode()}||${controlsJson.hashCode()}" }
    val tplIdKey = remember(rawJson) { rawJson.hashCode() }
    var playhead by remember(tplIdKey) { mutableDoubleStateOf(heroTimeSec) }
    var playing by remember(tplIdKey) { mutableStateOf(true) }
    var lastBmp by remember(tplIdKey) {
        mutableStateOf(
            StudioTextEffectRenderer.getCachedTemplateFrame(ctx, rawJson, controlsJson, heroTimeSec, dur)
        )
    }

    LaunchedEffect(key) {
        val renderT = if (playhead < 0.25) heroTimeSec else playhead
        StudioTextEffectRenderer.renderTemplateFrame(ctx, rawJson, controlsJson, renderT, dur, persistToDisk = kotlin.math.abs(renderT - heroTimeSec) < 0.08) { img ->
            if (img != null) lastBmp = img
        }
        if (kotlin.math.abs(renderT - heroTimeSec) >= 0.08) {
            StudioTextEffectRenderer.renderTemplateFrame(ctx, rawJson, controlsJson, heroTimeSec, dur, persistToDisk = true) {}
        }
    }

    LaunchedEffect(key, playing) {
        if (!playing) return@LaunchedEffect
        val step = 0.055
        while (playing) {
            val q = StudioTextEffectRenderer.quantizeTemplateTime(playhead, dur)
            val hit = StudioTextEffectRenderer.getCachedTemplateFrame(ctx, rawJson, controlsJson, q, dur)
            if (hit != null) {
                lastBmp = hit
            } else {
                StudioTextEffectRenderer.renderTemplateFrame(ctx, rawJson, controlsJson, q, dur) { rendered ->
                    if (rendered != null) lastBmp = rendered
                }
            }
            StudioTextEffectRenderer.prefetchTemplateFrames(ctx, rawJson, controlsJson, q, dur, stepSec = 0.05, count = 4)
            kotlinx.coroutines.delay((step * 1000).toLong())
            val next = playhead + step
            playhead = if (next >= dur) 0.0 else next
        }
    }

    Column(
        modifier = Modifier.fillMaxSize().padding(horizontal = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .clickable { playing = !playing },
            contentAlignment = Alignment.Center
        ) {
            val bmp = lastBmp
            if (bmp != null) {
                Image(
                    bitmap = bmp.asImageBitmap(),
                    contentDescription = "Animated template preview",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                CircularProgressIndicator(strokeWidth = 2.dp, color = accent, modifier = Modifier.size(18.dp))
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(18.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.55f))
                    .clickable { playing = !playing },
                contentAlignment = Alignment.Center
            ) {
                Text(if (playing) "❚❚" else "▶", color = Color.White, fontSize = 7.sp, fontWeight = FontWeight.Bold)
            }
            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(3.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(Color.White.copy(alpha = 0.18f))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth((playhead / dur).toFloat().coerceIn(0.02f, 1f))
                        .clip(RoundedCornerShape(2.dp))
                        .background(accent)
                )
            }
            Text(
                String.format(Locale.US, "%.1fs / %.1fs", playhead, dur),
                color = Color.White.copy(alpha = 0.75f),
                fontSize = 8.5.sp
            )
        }
    }
}

@Composable
private fun LiveTextPreviewStage(
    text: String,
    subtitle: String,
    colorHex: Long,
    bgEnabled: Boolean,
    fontSize: Float,
    align: String,
    effectStyle: String,
    isTemplate: Boolean,
    stageLabel: String,
    remoteItem: CatalogItem?,
    liveRawJson: String? = null,
    liveSampleText: String = "CLYPRA",
    liveTemplateRawJson: String? = null,
    liveTemplateControlsJson: String = "{}",
    liveTemplateDurationSec: Double = 4.0,
    liveTemplateHeroSec: Double = 1.0,
    isUpper: Boolean = false,
    badgeLabel: String
) {
    val palette = LocalClypraPalette.current
    val styleId = effectStyle.lowercase()
    val isPlaceholder = text.isBlank()
    val rawDisplay = if (isPlaceholder) "Your Title" else text
    val displayText = if (isUpper || styleId == "cinema") rawDisplay.uppercase(Locale.getDefault()) else rawDisplay
    val fgColor = if (styleId == "gold") Color(0xFFFCD34D) else Color(colorHex)
    val fontSp = (fontSize * 0.62f).coerceIn(12f, 26f).sp
    val trackingSp = if (styleId == "cinema") 2.4.sp else 0.sp
    val textAlign = when (align) {
        "left" -> TextAlign.Start
        "right" -> TextAlign.End
        else -> TextAlign.Center
    }
    val horizAlign = when (align) {
        "left" -> Alignment.Start
        "right" -> Alignment.End
        else -> Alignment.CenterHorizontally
    }
    val boxAlign = when (align) {
        "left" -> Alignment.CenterStart
        "right" -> Alignment.CenterEnd
        else -> Alignment.Center
    }
    val useLightBackdrop = (colorHex == 0xFF0B0E12L && !bgEnabled && !isTemplate && styleId != "gold" && remoteItem == null)
    val stageCtx = LocalContext.current
    var remoteBmp by remember(remoteItem?.thumbnailUrl) { mutableStateOf(remoteItem?.thumbnailUrl?.let { StudioThumbnailLoader.getCached(it) }) }
    LaunchedEffect(remoteItem?.thumbnailUrl) {
        val url = remoteItem?.thumbnailUrl ?: return@LaunchedEffect
        if (remoteBmp == null) remoteBmp = StudioThumbnailLoader.load(url, stageCtx)
    }
    val shadow = when (styleId) {
        "neon" -> Shadow(color = Color(0xFF7CC4E8), offset = Offset.Zero, blurRadius = 14f)
        "gold" -> Shadow(color = Color(0xFFF59E0B).copy(alpha = 0.75f), offset = Offset(0f, 3f), blurRadius = 8f)
        "retro" -> Shadow(color = Color(0xFFE11D48), offset = Offset(3f, 3f), blurRadius = 0f)
        "outline" -> Shadow(color = Color.Black, offset = Offset(1.5f, 1.5f), blurRadius = 2f)
        else -> Shadow(color = Color.Black.copy(alpha = if (useLightBackdrop) 0.16f else 0.55f), offset = Offset(0f, 2f), blurRadius = 4f)
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(148.dp)
            .clip(RoundedCornerShape(12.dp))
            .border(0.75.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(12.dp))
    ) {
        // Hardware-accelerated transparency checkerboard matching NLE preview stages
        Canvas(modifier = Modifier.fillMaxSize()) {
            val c1 = if (useLightBackdrop) Color(0xFFE2E8F0) else Color(0xFF0F1620)
            val c2 = if (useLightBackdrop) Color(0xFFCBD5E1) else Color(0xFF192330)
            drawRect(color = c1)
            val tile = 10.dp.toPx()
            val cols = kotlin.math.ceil(size.width / tile).toInt()
            val rows = kotlin.math.ceil(size.height / tile).toInt()
            for (r in 0 until rows) {
                for (c in 0 until cols) {
                    if ((r + c) % 2 == 1) {
                        drawRect(
                            color = c2,
                            topLeft = Offset(c * tile, r * tile),
                            size = Size(tile, tile)
                        )
                    }
                }
            }
        }
        Column(modifier = Modifier.fillMaxSize()) {
        // Dedicated header strip so badges never collide with preview content
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 12.dp, end = 12.dp, top = 9.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                stageLabel,
                color = (if (useLightBackdrop) Color.Black else Color.White).copy(alpha = 0.55f),
                fontSize = 8.5.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.6.sp
            )
            Spacer(Modifier.weight(1f))
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background((if (useLightBackdrop) Color.Black else palette.accentPrimary).copy(alpha = 0.14f))
                    .padding(horizontal = 8.dp, vertical = 2.5.dp)
            ) {
                Text(
                    badgeLabel,
                    color = if (useLightBackdrop) Color.Black.copy(alpha = 0.8f) else palette.accentPrimary,
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }

        // Dedicated centered stage area — live @clypra-studio/engine PNG when rawJson loaded!
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .padding(bottom = 8.dp)
        ) {
            val remoteUrl = remoteItem?.thumbnailUrl
            if (!liveTemplateRawJson.isNullOrBlank()) {
                StageEngineTemplatePreview(
                    rawJson = liveTemplateRawJson,
                    controlsJson = liveTemplateControlsJson,
                    durationSec = liveTemplateDurationSec,
                    heroTimeSec = liveTemplateHeroSec,
                    accent = palette.accentPrimary
                )
            } else if (!liveRawJson.isNullOrBlank()) {
                val ctx = LocalContext.current
                val rawLiveTxt = text.trim().ifEmpty { liveSampleText }
                val liveTxt = if (isUpper) rawLiveTxt.uppercase(Locale.getDefault()) else rawLiveTxt
                var fxBmp by remember(liveRawJson, liveTxt) {
                    mutableStateOf(StudioTextEffectRenderer.getCached(ctx, liveRawJson, liveTxt))
                }
                LaunchedEffect(liveRawJson, liveTxt) {
                    if (fxBmp == null) {
                        StudioTextEffectRenderer.render(ctx, liveRawJson, liveTxt) { rendered ->
                            if (rendered != null) fxBmp = rendered
                        }
                    }
                }
                Box(modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                    val bmp = fxBmp
                    if (bmp != null) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = liveTxt,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.height(96.dp)
                        )
                    } else {
                        CircularProgressIndicator(strokeWidth = 2.dp, color = palette.accentPrimary, modifier = Modifier.size(18.dp))
                    }
                }
            } else if (remoteItem != null && !remoteUrl.isNullOrBlank()) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.Center
                ) {
                    val bmp = remoteBmp
                    if (bmp != null) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = remoteItem.title,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.height(96.dp).clip(RoundedCornerShape(6.dp))
                        )
                    } else {
                        CircularProgressIndicator(strokeWidth = 2.dp, color = palette.accentPrimary, modifier = Modifier.size(18.dp))
                    }
                }
            } else {
                // Styled preview content
                val textBlock: @Composable () -> Unit = {
                    Column(horizontalAlignment = horizAlign) {
                        if (styleId == "glitch") {
                            Box {
                                Text(
                                    displayText,
                                    color = Color(0xFF22D3EE).copy(alpha = 0.85f),
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = fontSp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    textAlign = textAlign,
                                    modifier = Modifier.offset(x = (-2).dp, y = (-0.5).dp)
                                )
                                Text(
                                    displayText,
                                    color = Color(0xFFF43F5E).copy(alpha = 0.85f),
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = fontSp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    textAlign = textAlign,
                                    modifier = Modifier.offset(x = 2.dp, y = 0.5.dp)
                                )
                                Text(
                                    displayText,
                                    color = fgColor,
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = fontSp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    textAlign = textAlign
                                )
                            }
                        } else if (styleId == "outline") {
                            MultiPassStrokedText(
                                text = displayText,
                                fill = fgColor,
                                strokeColor = Color.Black,
                                strokeDp = 1.8f,
                                fontSizeSp = fontSp.value,
                                letterSpacingSp = trackingSp.value,
                                textAlign = textAlign,
                                maxLines = 3
                            )
                        } else if (styleId == "outline-light") {
                            MultiPassStrokedText(
                                text = displayText,
                                fill = fgColor,
                                strokeColor = Color.White,
                                strokeDp = 1.8f,
                                fontSizeSp = fontSp.value,
                                letterSpacingSp = trackingSp.value,
                                textAlign = textAlign,
                                maxLines = 3
                            )
                        } else if (styleId == "gold") {
                            MultiPassStrokedText(
                                text = displayText,
                                fill = Color(0xFFFCD34D),
                                strokeColor = Color(0xFFB45309),
                                strokeDp = 1.5f,
                                fontSizeSp = fontSp.value,
                                letterSpacingSp = trackingSp.value,
                                textAlign = textAlign,
                                maxLines = 3
                            )
                        } else {
                            val resolvedFg = if (styleId == "pill-yellow") Color(0xFF0B0E12) else fgColor
                            val resolvedShadow = when (styleId) {
                                "neon" -> Shadow(color = Color(0xFF7CC4E8), offset = Offset.Zero, blurRadius = 14f)
                                "retro" -> Shadow(color = Color(0xFFE11D48), offset = Offset(2.5f, 2.5f), blurRadius = 0f)
                                "shadow-hard" -> Shadow(color = Color.Black, offset = Offset(2.5f, 2.5f), blurRadius = 0f)
                                "shadow-soft" -> Shadow(color = Color.White.copy(alpha = 0.72f), offset = Offset.Zero, blurRadius = 10f)
                                "pill-yellow", "pill-dark" -> null
                                else -> shadow
                            }
                            Text(
                                displayText,
                                color = resolvedFg,
                                fontWeight = FontWeight.Bold,
                                fontSize = fontSp,
                                letterSpacing = trackingSp,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                                textAlign = textAlign,
                                style = TextStyle(shadow = resolvedShadow)
                            )
                        }
                        if (subtitle.isNotBlank()) {
                            Text(
                                subtitle,
                                color = if (useLightBackdrop) Color.Black.copy(alpha = 0.68f) else Color.White.copy(alpha = 0.8f),
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                textAlign = textAlign
                            )
                        }
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(boxAlign)
                        .padding(horizontal = 14.dp),
                    contentAlignment = boxAlign
                ) {
                    if (isTemplate) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .widthIn(max = 280.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color.Black.copy(alpha = 0.72f))
                                .border(0.75.dp, Color.White.copy(alpha = 0.16f), RoundedCornerShape(8.dp))
                                .padding(horizontal = 12.dp, vertical = 7.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .width(3.5.dp)
                                    .height(if (subtitle.isNotBlank()) 34.dp else 20.dp)
                                    .clip(RoundedCornerShape(2.dp))
                                    .background(if (styleId == "gold") Color(0xFFFBBF24) else palette.accentPrimary)
                            )
                            Spacer(Modifier.width(8.dp))
                            textBlock()
                        }
                    } else if (bgEnabled || styleId == "pill-dark" || styleId == "pill-yellow") {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(7.dp))
                                .background(if (styleId == "pill-yellow") Color(0xFFFACC15) else Color.Black.copy(alpha = 0.74f))
                                .padding(horizontal = 12.dp, vertical = 6.dp)
                        ) { textBlock() }
                    } else {
                        textBlock()
                    }
                }
            }
        }
        }
    }
}

@Composable
private fun TextApiStatusRow(isOnline: Boolean, label: String, isLoading: Boolean) {
    val palette = LocalClypraPalette.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(6.dp).clip(CircleShape).background(if (isOnline) palette.success else palette.warning))
        Spacer(Modifier.width(5.dp))
        Text(
            if (isOnline) label else "Offline Cache",
            color = if (isOnline) palette.success else palette.warning,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f)
        )
        if (isLoading) CircularProgressIndicator(color = palette.accentPrimary, strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
    }
}

/**
 * Crisp 8-direction multi-pass outline stroke matching desktop WebkitTextStroke.
 */
@Composable
internal fun MultiPassStrokedText(
    text: String,
    fill: Color,
    strokeColor: Color,
    strokeDp: Float = 1.8f,
    fontSizeSp: Float = 14f,
    letterSpacingSp: Float = 0f,
    textAlign: TextAlign = TextAlign.Center,
    fontWeight: FontWeight = FontWeight.ExtraBold,
    maxLines: Int = 1
) {
    val diag = strokeDp * 0.71f
    val offsets = listOf(
        -strokeDp to 0f, strokeDp to 0f,
        0f to -strokeDp, 0f to strokeDp,
        -diag to -diag, diag to -diag,
        -diag to diag, diag to diag
    )
    Box(contentAlignment = Alignment.Center) {
        offsets.forEach { (ox, oy) ->
            Text(
                text = text,
                color = strokeColor,
                fontWeight = fontWeight,
                fontSize = fontSizeSp.sp,
                letterSpacing = letterSpacingSp.sp,
                maxLines = maxLines,
                overflow = TextOverflow.Ellipsis,
                textAlign = textAlign,
                modifier = Modifier.offset(x = ox.dp, y = oy.dp)
            )
        }
        Text(
            text = text,
            color = fill,
            fontWeight = fontWeight,
            fontSize = fontSizeSp.sp,
            letterSpacing = letterSpacingSp.sp,
            maxLines = maxLines,
            overflow = TextOverflow.Ellipsis,
            textAlign = textAlign
        )
    }
}

@Composable
private fun StyledGlyphSample(styleId: String, fgHex: Long, pillHex: Long?) {
    val fg = Color(fgHex)
    val sample: @Composable () -> Unit = {
        when (styleId) {
            "outline" -> MultiPassStrokedText("Aa", fg, Color.Black, strokeDp = 1.4f, fontSizeSp = 13.5f)
            "outline-light" -> MultiPassStrokedText("Aa", fg, Color.White, strokeDp = 1.4f, fontSizeSp = 13.5f)
            "gold" -> MultiPassStrokedText("Aa", fg, Color(0xFFB45309), strokeDp = 1.2f, fontSizeSp = 13.5f)
            "glitch" -> Box {
                Text("Aa", color = Color(0xFF22D3EE).copy(alpha = 0.85f), fontWeight = FontWeight.ExtraBold, fontSize = 13.5.sp, modifier = Modifier.offset(x = (-1.5).dp, y = (-0.4).dp))
                Text("Aa", color = Color(0xFFF43F5E).copy(alpha = 0.85f), fontWeight = FontWeight.ExtraBold, fontSize = 13.5.sp, modifier = Modifier.offset(x = 1.5.dp, y = 0.4.dp))
                Text("Aa", color = fg, fontWeight = FontWeight.ExtraBold, fontSize = 13.5.sp)
            }
            else -> {
                val sh = when (styleId) {
                    "neon" -> Shadow(color = Color(0xFF7CC4E8), offset = Offset.Zero, blurRadius = 8f)
                    "retro" -> Shadow(color = Color(0xFFE11D48), offset = Offset(1.8f, 1.8f), blurRadius = 0f)
                    "shadow-hard" -> Shadow(color = Color.Black, offset = Offset(2.4f, 2.4f), blurRadius = 0f)
                    "shadow-soft" -> Shadow(color = Color.White.copy(alpha = 0.75f), offset = Offset.Zero, blurRadius = 8f)
                    else -> null
                }
                Text(
                    if (styleId == "cinema") "AA" else "Aa",
                    color = fg,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = if (styleId == "cinema") 11.5.sp else 13.5.sp,
                    letterSpacing = if (styleId == "cinema") 1.8.sp else 0.sp,
                    style = TextStyle(shadow = sh)
                )
            }
        }
    }
    if (pillHex != null) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(4.dp))
                .background(if (pillHex == 0xFF000000L) Color.Black.copy(alpha = 0.78f) else Color(pillHex))
                .padding(horizontal = 6.dp, vertical = 3.dp),
            contentAlignment = Alignment.Center
        ) { sample() }
    } else {
        sample()
    }
}

@Composable
private fun ShimmerBox(
    modifier: Modifier = Modifier,
    phaseOffset: Float = 0f,
    cornerRadiusDp: Int = 12
) {
    val palette = LocalClypraPalette.current
    val transition = rememberInfiniteTransition(label = "cardShimmer")
    val shift by transition.animateFloat(
        initialValue = -1f,
        targetValue = 2f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1250, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "shimmerShift"
    )
    val base = palette.surfaceRaised
    val highlight = if (palette.isDark) Color.White.copy(alpha = 0.11f) else Color.White.copy(alpha = 0.72f)
    val pos = ((shift + phaseOffset) % 3f) - 1f
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(cornerRadiusDp.dp))
            .background(base)
            .background(
                Brush.linearGradient(
                    colors = listOf(Color.Transparent, highlight, Color.Transparent),
                    start = Offset(pos * 240f, 0f),
                    end = Offset(pos * 240f + 160f, 160f)
                )
            )
    )
}

@Composable
private fun TextCardGridSkeleton() {
    Column(
        modifier = Modifier.fillMaxWidth().height(216.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        for (row in 0 until 2) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                for (col in 0 until 3) {
                    val idx = row * 3 + col
                    ShimmerBox(
                        modifier = Modifier.weight(1f).aspectRatio(1f),
                        phaseOffset = idx * 0.14f,
                        cornerRadiusDp = 12
                    )
                }
            }
        }
    }
}

/**
 * Exact desktop parity card mirroring `EffectCard.tsx` and `TemplateCard.tsx`:
 * square `rounded-xl` surface, centered PNG with drop shadow, and footer row
 * inside the card with truncated label + 18dp circular `+` quick-add action.
 */
private fun filterTextCatalog(
    source: List<CatalogItem>,
    isTemplate: Boolean,
    libScope: String,
    query: String
): List<CatalogItem> {
    val base = when (libScope) {
        "saved" -> TextLibraryStore.saved.filter { it.isTemplate == isTemplate }.map { it.item }
        "recent" -> TextLibraryStore.recent.filter { it.isTemplate == isTemplate }.map { it.item }
        "offline" -> {
            val savedOff = TextLibraryStore.saved.filter { it.isTemplate == isTemplate && TextLibraryStore.isOffline(it.id) }.map { it.item }
            val liveOff = source.filter { TextLibraryStore.isOffline(it.id) }
            (savedOff + liveOff).distinctBy { it.id }
        }
        else -> source
    }
    val q = query.trim().lowercase(Locale.US)
    if (q.isEmpty()) return base
    return base.filter { item ->
        item.title.lowercase(Locale.US).contains(q) ||
            item.category.lowercase(Locale.US).contains(q) ||
            (item.renderer?.lowercase(Locale.US)?.contains(q) == true) ||
            item.tags.any { it.lowercase(Locale.US).contains(q) }
    }
}

@Composable
private fun LibraryScopeAndSearchBar(
    libScope: String,
    onScopeChange: (String) -> Unit,
    searchQuery: String,
    onQueryChange: (String) -> Unit,
    isTemplate: Boolean,
    savedCount: Int,
    cacheSizeLabel: String,
    onClearCache: () -> Unit
) {
    val palette = LocalClypraPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            listOf(
                "all" to "All",
                "saved" to "★ Saved ($savedCount)",
                "recent" to "Recent",
                "offline" to "↓ Offline"
            ).forEach { (id, lbl) ->
                val on = libScope == id
                Surface(
                    color = if (on) palette.accentPrimary else palette.surfaceRaised,
                    shape = RoundedCornerShape(999.dp),
                    modifier = Modifier.height(24.dp).clip(RoundedCornerShape(999.dp)).clickable { onScopeChange(id) }
                ) {
                    Box(Modifier.padding(horizontal = 9.dp), contentAlignment = Alignment.Center) {
                        Text(lbl, color = if (on) palette.accentOnPrimary else palette.textMuted, fontSize = 10.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium)
                    }
                }
            }
            Spacer(Modifier.weight(1f))
            Surface(
                color = palette.surfaceRaised,
                shape = RoundedCornerShape(999.dp),
                modifier = Modifier.height(22.dp).clip(RoundedCornerShape(999.dp)).clickable(onClick = onClearCache)
            ) {
                Box(Modifier.padding(horizontal = 7.dp), contentAlignment = Alignment.Center) {
                    Text(cacheSizeLabel.ifEmpty { "0 KB" }, color = palette.textMuted, fontSize = 9.sp)
                }
            }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(30.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(palette.surfaceRaised)
                .padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Icon(Icons.Rounded.Search, contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(13.dp))
            Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                if (searchQuery.isEmpty()) {
                    Text(
                        if (isTemplate) "Search templates, tags…" else "Search effects, tags, fonts…",
                        color = palette.textMuted.copy(alpha = 0.7f),
                        fontSize = 11.5.sp
                    )
                }
                BasicTextField(
                    value = searchQuery,
                    onValueChange = onQueryChange,
                    singleLine = true,
                    textStyle = TextStyle(color = palette.textPrimary, fontSize = 11.5.sp),
                    modifier = Modifier.fillMaxWidth()
                )
            }
            if (searchQuery.isNotEmpty()) {
                Icon(
                    Icons.Rounded.Close,
                    contentDescription = "Clear search",
                    tint = palette.textMuted,
                    modifier = Modifier.size(14.dp).clickable { onQueryChange("") }
                )
            }
        }
    }
}

@Composable
private fun DesktopCatalogCard(
    item: CatalogItem,
    selected: Boolean,
    isTemplate: Boolean,
    isSaved: Boolean = false,
    isOffline: Boolean = false,
    onToggleSave: (() -> Unit)? = null,
    onSelect: () -> Unit,
    onQuickAdd: () -> Unit
) {
    val palette = LocalClypraPalette.current
    val cardCtx = LocalContext.current
    var bmp by remember(item.thumbnailUrl) { mutableStateOf(item.thumbnailUrl?.let { StudioThumbnailLoader.getCached(it) }) }
    var failed by remember(item.thumbnailUrl) { mutableStateOf(false) }
    LaunchedEffect(item.thumbnailUrl) {
        val url = item.thumbnailUrl
        if (url.isNullOrBlank()) {
            failed = true
            return@LaunchedEffect
        }
        if (bmp == null) {
            val loaded = StudioThumbnailLoader.load(url, cardCtx)
            if (loaded != null) bmp = loaded else failed = true
        }
    }

    val shape = RoundedCornerShape(12.dp)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(1f)
            .clip(shape)
            .background(palette.surfaceRaised.copy(alpha = if (selected) 0.85f else 0.45f))
            .border(
                width = if (selected) 1.5.dp else 0.75.dp,
                color = if (selected) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.5f),
                shape = shape
            )
            .clickable(onClick = onSelect)
            .padding(6.dp),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .clip(RoundedCornerShape(8.dp))
                .background(if (palette.isDark) Color(0xFF0E141C) else Color(0xFF141B24)),
            contentAlignment = Alignment.Center
        ) {
            val loaded = bmp
            when {
                loaded != null -> Image(
                    bitmap = loaded.asImageBitmap(),
                    contentDescription = item.title,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize().padding(2.dp)
                )
                failed -> if (isTemplate) {
                    Icon(painterResource(ClypraIcons.LaunchTemplates), contentDescription = null, tint = palette.textMuted, modifier = Modifier.size(18.dp))
                } else {
                    Text("Aa", color = palette.textMuted, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                }
                else -> ShimmerBox(modifier = Modifier.fillMaxSize(), cornerRadiusDp = 8)
            }
            if (onToggleSave != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .size(18.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.42f))
                        .clickable(onClick = onToggleSave),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = if (isSaved) Icons.Rounded.Star else Icons.Rounded.StarBorder,
                        contentDescription = if (isSaved) "Saved" else "Save offline",
                        tint = if (isSaved) Color(0xFFFCD34D) else palette.textMuted.copy(alpha = 0.8f),
                        modifier = Modifier.size(11.dp)
                    )
                }
            }
            if (isOffline) {
                Icon(
                    imageVector = Icons.Rounded.ArrowCircleDown,
                    contentDescription = "Offline cached",
                    tint = palette.success,
                    modifier = Modifier.align(Alignment.TopEnd).size(12.dp).background(Color.Black.copy(alpha = 0.55f), CircleShape)
                )
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(
                item.title,
                color = if (selected) palette.textPrimary else palette.textMuted,
                fontSize = 9.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Box(
                modifier = Modifier
                    .size(18.dp)
                    .clip(CircleShape)
                    .background(if (selected) palette.accentPrimary else palette.surfaceCard.copy(alpha = 0.7f))
                    .border(
                        width = 0.75.dp,
                        color = if (selected) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.7f),
                        shape = CircleShape
                    )
                    .clickable(onClick = onQuickAdd),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Add,
                    contentDescription = "Add to timeline",
                    tint = if (selected) palette.accentOnPrimary else palette.textMuted,
                    modifier = Modifier.size(11.dp)
                )
            }
        }
    }
}

private fun mapCategoryToLocalEffect(cat: String): String = when (cat) {
    "neon" -> "neon"
    "glitch" -> "glitch"
    "retro" -> "retro"
    "outline" -> "outline"
    "metallic", "gradient", "3d" -> "gold"
    "cinematic" -> "cinema"
    else -> "none"
}

@Composable
fun CaptionsSheet(store: PrototypeStore) {
    CaptionsStudioSheet(store)
}
