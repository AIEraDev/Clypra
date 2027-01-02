package com.clypra.mobile.prototype.ui.editor.sheets

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.FormatAlignLeft
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.GraphicEq
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.unit.Velocity
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.engine.StudioTextEffectRenderer
import com.clypra.mobile.prototype.engine.WhisperModelCatalog
import com.clypra.mobile.prototype.engine.WhisperModelManager
import com.clypra.mobile.prototype.model.*
import com.clypra.mobile.prototype.state.EditorSheet
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.ClypraPalette
import com.clypra.mobile.prototype.theme.ClypraRadius
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import com.clypra.mobile.prototype.ui.components.StudioThumbnailLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val CAPTION_PREVIEW_TWO_WORDS = "Stay sharp"

private enum class CaptionStyleCategory(val label: String) {
    PLAIN("Plain"),
    HIGHLIGHT("Highlight")
}

@Composable
private fun HighlightCardPreview(style: CaptionHighlightStyle) {
    val accent = runCatching { Color(android.graphics.Color.parseColor(style.color)) }.getOrDefault(Color(0xFFFFD166))
    val activeText = runCatching { Color(android.graphics.Color.parseColor(style.textColor ?: "#FFD166")) }.getOrDefault(Color(0xFFFFD166))
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Text("Stay", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 1)
        Box(modifier = Modifier.width(IntrinsicSize.Max), contentAlignment = Alignment.Center) {
            when (style.kind) {
                "pill", "block", "inverted" -> Box(
                    Modifier
                        .matchParentSize()
                        .background(accent, RoundedCornerShape(if (style.kind == "pill") 30.dp else 5.dp))
                )
                "outline" -> Box(
                    Modifier
                        .matchParentSize()
                        .border(1.8.dp, accent, RoundedCornerShape(5.dp))
                )
                "marker" -> Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(6.dp)
                        .background(accent.copy(alpha = 0.78f))
                )
                "underline" -> Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(2.5.dp)
                        .background(accent)
                )
                "baseline" -> Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(4.dp)
                        .background(accent)
                )
                "double-underline" -> Column(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    Box(Modifier.fillMaxWidth().height(1.8.dp).background(accent))
                    Box(Modifier.fillMaxWidth().height(1.8.dp).background(accent))
                }
            }
            Text(
                "sharp",
                color = if (style.kind == "word-color" || style.kind == "glow") accent else activeText,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                modifier = Modifier.padding(
                    horizontal = if (style.kind in setOf("pill", "block", "inverted", "outline")) 4.dp else 1.dp,
                    vertical = if (style.kind in setOf("pill", "block", "inverted", "outline")) 2.dp else 0.dp
                )
            )
        }
    }
}

/**
 * Full-screen mobile Caption Studio:
 * - Two tabs only: Plain & Highlight (Import and Cues removed).
 * - Clean 2-column grid with generous card height & text size.
 * - Tapping a selected style unselects it.
 * - Sticky bottom dock (preview + source clip picker + Generate / Manage model)
 *   appears ONLY when a caption style is selected (or when editing an existing cue).
 * - Plain captions render static (`isAnimated = false`, `activeWordIdx = -1`) with zero scaling.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptionsStudioSheet(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val isDark = palette.isDark
    val glassBg = if (isDark) Color.White.copy(alpha = 0.09f) else Color.Black.copy(alpha = 0.055f)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    val captionClips = store.activeProject?.clips
        ?.filter { it.kind == ClipKind.CAPTION }
        ?.sortedBy { it.startTimeSec }
        .orEmpty()
    val editingCaption = store.selectedClip?.takeIf { it.kind == ClipKind.CAPTION }

    val sourceClips = remember(store.activeProject?.clips) {
        store.activeProject?.clips?.filter { clip ->
            (clip.kind == ClipKind.AUDIO || clip.kind == ClipKind.VIDEO) &&
                clip.volume > 0f &&
                !clip.mediaAssetId.isNullOrBlank()
        }.orEmpty()
    }

    var styleCategory by remember { mutableStateOf(CaptionStyleCategory.PLAIN) }
    var selectedSourceClipId by remember {
        mutableStateOf(
            store.selectedClip?.takeIf { c -> sourceClips.any { it.id == c.id } }?.id
                ?: sourceClips.firstOrNull()?.id
        )
    }
    var clipMenuExpanded by remember { mutableStateOf(false) }

    var plainStyles by remember { mutableStateOf<List<PlainCaptionStyle>>(emptyList()) }
    var highlightStyles by remember { mutableStateOf<List<CaptionHighlightStyle>>(emptyList()) }
    var apiPlainItems by remember { mutableStateOf(RemoteCatalogClient.loadCache(CatalogKind.CAPTION_STYLE)) }
    var selectedPlain by remember { mutableStateOf<PlainCaptionStyle?>(null) }
    var selectedApiItem by remember { mutableStateOf<CatalogItem?>(null) }
    var selectedApiRawJson by remember { mutableStateOf<String?>(null) }
    var selectedHighlight by remember { mutableStateOf<CaptionHighlightStyle?>(null) }

    var selectedFont by remember { mutableStateOf("Outfit") }
    var fontSizePx by remember { mutableStateOf(54.0) }
    var activeHex by remember { mutableStateOf("#FACC15") }
    var inactiveHex by remember { mutableStateOf("#FFFFFF") }
    var bgEnabled by remember { mutableStateOf(false) }
    var isUpper by remember { mutableStateOf(false) }

    var statusBanner by remember { mutableStateOf<String?>(null) }
    var whisperModelId by remember { mutableStateOf("tiny") }
    var whisperInstalled by remember(whisperModelId) { mutableStateOf(WhisperModelManager.isInstalled(ctx, whisperModelId)) }
    var whisperDownloading by remember { mutableStateOf(false) }
    var whisperProgress by remember { mutableStateOf(0f) }
    var whisperDlStatus by remember { mutableStateOf("") }
    val whisperTranscribing = store.isGeneratingCaptions
    var whisperError by remember { mutableStateOf<String?>(null) }
    var showModelSheet by remember { mutableStateOf(false) }
    var generatingElapsedSec by remember { mutableIntStateOf(0) }

    LaunchedEffect(store.isGeneratingCaptions, store.captionGenerationStartedMs) {
        if (!store.isGeneratingCaptions) {
            generatingElapsedSec = 0
            return@LaunchedEffect
        }
        while (store.isGeneratingCaptions) {
            generatingElapsedSec = ((System.currentTimeMillis() - store.captionGenerationStartedMs) / 1000L).toInt().coerceAtLeast(0)
            delay(1000L)
        }
    }

    val selectedSourceClip = sourceClips.firstOrNull { it.id == selectedSourceClipId }
    val hasSelectedStyle = if (styleCategory == CaptionStyleCategory.PLAIN) {
        selectedPlain != null || selectedApiItem != null
    } else {
        selectedHighlight != null
    }
    val showDock = editingCaption != null || hasSelectedStyle

    val resolvedStyleJson = remember(styleCategory, selectedPlain, selectedApiRawJson, selectedHighlight, selectedFont, fontSizePx, inactiveHex, activeHex, bgEnabled, isUpper) {
        if (styleCategory == CaptionStyleCategory.HIGHLIGHT) {
            selectedHighlight?.toPresetJson(fontFamily = selectedFont, fontSizePx = fontSizePx) ?: "{}"
        } else {
            val base = selectedApiRawJson
                ?: selectedPlain?.toPresetJson(fontFamilyOverride = selectedFont, fontSizeOverride = fontSizePx)
            SubtitleTools.applyOverrides(
                baseJson = base,
                fontFamily = selectedFont,
                inactiveHex = inactiveHex,
                activeHex = activeHex,
                bgEnabled = bgEnabled,
                uppercase = isUpper,
                fontSizePx = fontSizePx
            )
        }
    }

    val resolvedStyleLabel = when (styleCategory) {
        CaptionStyleCategory.HIGHLIGHT -> selectedHighlight?.name ?: "Highlight"
        CaptionStyleCategory.PLAIN -> selectedApiItem?.title ?: selectedPlain?.name ?: "Plain"
    }

    val previewSampleText = CAPTION_PREVIEW_TWO_WORDS

    LaunchedEffect(Unit) {
        val loadedPlain = withContext(Dispatchers.IO) {
            runCatching {
                ctx.assets.open("caption-presets/plain-v1.json").bufferedReader().use {
                    SubtitleTools.decodePlainStyles(it.readText())
                }
            }.getOrDefault(emptyList())
        }
        val loadedHighlight = withContext(Dispatchers.IO) {
            runCatching {
                ctx.assets.open("caption-presets/highlight-v1.json").bufferedReader().use {
                    SubtitleTools.decodeHighlightStyles(it.readText())
                }
            }.getOrDefault(emptyList())
        }
        plainStyles = loadedPlain
        highlightStyles = loadedHighlight

        // Pre-select ONLY when editing an existing caption cue; new sessions start unselected.
        val savedId = editingCaption?.captionStyleJson?.let {
            runCatching { JSONObject(it).optString("id") }.getOrNull()
        }
        if (!savedId.isNullOrBlank()) {
            loadedHighlight.firstOrNull { it.id == savedId }?.let {
                selectedHighlight = it
                styleCategory = CaptionStyleCategory.HIGHLIGHT
            } ?: loadedPlain.firstOrNull { it.id == savedId }?.let { style ->
                selectedPlain = style
                styleCategory = CaptionStyleCategory.PLAIN
                selectedFont = style.fontFamily.replace(" Variable", "")
                fontSizePx = style.fontSize
                inactiveHex = style.fillColor
                activeHex = style.fillColor
                bgEnabled = style.backgroundColor != null
                isUpper = false
            }
        }

        // Fetch live desktop-parity Plain catalog (same GET /captions endpoint).
        if (store.scenario.isOnline) {
            val live = withContext(Dispatchers.IO) { RemoteCatalogClient.fetchCaptionStylesBlocking() }
            if (!live.isNullOrEmpty()) {
                apiPlainItems = live
            }
        }
    }

    fun runGenerate() {
        val target = selectedSourceClip ?: run {
            statusBanner = "Select a video or audio clip first."
            return
        }
        whisperError = null
        statusBanner = null
        store.startCaptionGeneration(
            context = ctx,
            modelId = whisperModelId,
            target = target,
            styleLabel = resolvedStyleLabel,
            styleJson = resolvedStyleJson,
            revisionId = selectedApiItem?.revisionId,
            contentHash = selectedApiItem?.contentHash,
            onSuccess = { count ->
                statusBanner = "Generated $count captions from ${target.name}."
                store.activeSheet = EditorSheet.NONE
            }
        )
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
                .fillMaxHeight(0.95f)
                .navigationBarsPadding()
                .imePadding()
        ) {
            // Header
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 6.dp)
            ) {
                Text(
                    if (editingCaption != null) "Edit Caption" else "Captions Studio",
                    color = palette.textPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(glassBg)
                        .clickable { store.activeSheet = EditorSheet.NONE },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painterResource(ClypraIcons.Close),
                        contentDescription = "Close",
                        tint = palette.textPrimary,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }

            // Persistent generating status banner (visible regardless of tab, scroll, or style selection)
            AnimatedVisibility(visible = store.isGeneratingCaptions) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(palette.accentPrimary.copy(alpha = 0.14f))
                        .border(0.8.dp, palette.accentPrimary.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    CircularProgressIndicator(
                        color = palette.accentPrimary,
                        strokeWidth = 2.dp,
                        modifier = Modifier.size(16.dp)
                    )
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        Text(
                            "Generating captions · ${generatingElapsedSec}s",
                            color = palette.textPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            "${store.captionGenerationClipName ?: "Selected clip"} · You can close this sheet while generating",
                            color = palette.textMuted,
                            fontSize = 10.5.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Text(
                        "Cancel",
                        color = palette.danger,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .clickable { store.cancelCaptionGeneration() }
                            .padding(horizontal = 6.dp, vertical = 4.dp)
                    )
                }
            }

            // Flagship Plain & Highlight segmented tab control
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 6.dp)
                    .clip(RoundedCornerShape(15.dp))
                    .background(palette.surfaceRaised.copy(alpha = 0.72f))
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                CaptionStyleCategory.entries.forEach { category ->
                    val active = styleCategory == category
                    val bgBrush = if (active) {
                        Brush.linearGradient(listOf(palette.accentPrimary, palette.accentPrimary.copy(alpha = 0.78f)))
                    } else {
                        Brush.linearGradient(listOf(palette.surfaceRaised, palette.surfaceRaised))
                    }
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .height(42.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(bgBrush)
                            .border(
                                width = 0.8.dp,
                                color = if (active) palette.accentPrimary.copy(alpha = 0.85f) else palette.borderDefault.copy(alpha = 0.55f),
                                shape = RoundedCornerShape(12.dp)
                            )
                            .clickable { styleCategory = category },
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = if (category == CaptionStyleCategory.PLAIN) Icons.AutoMirrored.Rounded.FormatAlignLeft else Icons.Rounded.AutoAwesome,
                            contentDescription = null,
                            tint = if (active) palette.accentOnPrimary else palette.textMuted,
                            modifier = Modifier.size(15.dp)
                        )
                        Spacer(Modifier.width(7.dp))
                        Text(
                            category.label,
                            color = if (active) palette.accentOnPrimary else palette.textMuted,
                            fontSize = 13.sp,
                            fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold
                        )
                    }
                }
            }

    val consumeSheetScroll = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                Offset(0f, available.y)

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity =
                Velocity(0f, available.y)
        }
    }

    // Caption grid
            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .nestedScroll(consumeSheetScroll)
                    .padding(horizontal = 16.dp),
                contentPadding = PaddingValues(top = 8.dp, bottom = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (styleCategory == CaptionStyleCategory.PLAIN) {
                    val mergedApi = apiPlainItems.filter { api -> plainStyles.none { it.id == api.id } }
                    items(plainStyles, key = { "plain-${it.id}" }) { style ->
                        val active = selectedApiItem == null && selectedPlain?.id == style.id
                        val styleJson = remember(style) { style.toPresetJson() }
                        var renderedSwatch by remember(styleJson) {
                            mutableStateOf(
                                StudioTextEffectRenderer.getCachedCaptionFrame(
                                    ctx, CAPTION_PREVIEW_TWO_WORDS, styleJson, -1
                                )
                            )
                        }
                        LaunchedEffect(styleJson) {
                            if (renderedSwatch == null) {
                                StudioTextEffectRenderer.renderCaptionFrame(
                                    ctx, CAPTION_PREVIEW_TWO_WORDS, styleJson, -1, 1.0, persistToDisk = true
                                ) { bmp -> if (bmp != null) renderedSwatch = bmp }
                            }
                        }
                        val fillCol = remember(style.fillColor) { parseCssColor(style.fillColor, Color.White) }
                        val bgCol = remember(style.backgroundColor) { style.backgroundColor?.let { parseCssColor(it, Color.Transparent) } ?: Color.Transparent }
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(110.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(palette.surfaceRaised.copy(alpha = if (active) 0.94f else 0.58f))
                                .border(
                                    width = if (active) 1.6.dp else 0.75.dp,
                                    color = if (active) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.55f),
                                    shape = RoundedCornerShape(12.dp)
                                )
                                .clickable {
                                    selectedPlain = if (active) null else style
                                    selectedApiItem = null
                                    selectedApiRawJson = null
                                    selectedHighlight = null
                                    if (!active) {
                                        selectedFont = style.fontFamily.replace(" Variable", "")
                                        fontSizePx = style.fontSize
                                        inactiveHex = style.fillColor
                                        activeHex = style.fillColor
                                        bgEnabled = style.backgroundColor != null
                                        isUpper = false
                                    }
                                }
                                .padding(horizontal = 10.dp, vertical = 10.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(58.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                val bmp = renderedSwatch
                                if (bmp != null) {
                                    Image(
                                        bmp.asImageBitmap(),
                                        contentDescription = style.name,
                                        contentScale = ContentScale.Fit,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                } else {
                                    Text(
                                        CAPTION_PREVIEW_TWO_WORDS,
                                        color = fillCol,
                                        fontSize = 18.sp,
                                        fontWeight = if (style.fontWeight >= 700) FontWeight.ExtraBold else FontWeight.SemiBold,
                                        maxLines = 1,
                                        modifier = if (bgCol.alpha > 0f) {
                                            Modifier.background(bgCol, RoundedCornerShape(8.dp)).padding(horizontal = 10.dp, vertical = 5.dp)
                                        } else Modifier
                                    )
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                style.name,
                                color = if (active) palette.textPrimary else palette.textMuted,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                    items(mergedApi, key = { "api-${it.id}" }) { item ->
                        val active = selectedApiItem?.id == item.id
                        var specJson by remember(item.id, item.revisionId) { mutableStateOf<String?>(null) }
                        var renderedSwatch by remember(specJson) {
                            mutableStateOf(
                                specJson?.let {
                                    StudioTextEffectRenderer.getCachedCaptionFrame(
                                        ctx, CAPTION_PREVIEW_TWO_WORDS, it, -1
                                    )
                                }
                            )
                        }
                        LaunchedEffect(item.id, item.revisionId) {
                            val raw = withContext(Dispatchers.IO) {
                                RemoteCatalogClient.fetchCaptionStyleSpecBlocking(item.id, item.revisionId)
                            }
                            if (raw != null) {
                                val staticSpec = runCatching {
                                    JSONObject(raw).apply {
                                        put("activeScale", 1.0)
                                        put("activeWordAnim", "none")
                                    }.toString()
                                }.getOrDefault(raw)
                                specJson = staticSpec
                                val cached = StudioTextEffectRenderer.getCachedCaptionFrame(
                                    ctx, CAPTION_PREVIEW_TWO_WORDS, staticSpec, -1
                                )
                                if (cached != null) {
                                    renderedSwatch = cached
                                } else {
                                    StudioTextEffectRenderer.renderCaptionFrame(
                                        ctx, CAPTION_PREVIEW_TWO_WORDS, staticSpec, -1, 1.0, persistToDisk = true
                                    ) { bmp -> if (bmp != null) renderedSwatch = bmp }
                                }
                            }
                        }
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(110.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(palette.surfaceRaised.copy(alpha = if (active) 0.94f else 0.58f))
                                .border(
                                    width = if (active) 1.6.dp else 0.75.dp,
                                    color = if (active) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.55f),
                                    shape = RoundedCornerShape(12.dp)
                                )
                                .clickable {
                                    if (active) {
                                        selectedApiItem = null
                                        selectedApiRawJson = null
                                    } else {
                                        selectedApiItem = item
                                        selectedPlain = null
                                        selectedHighlight = null
                                        val loaded = specJson
                                        if (loaded != null) {
                                            selectedApiRawJson = loaded
                                            runCatching {
                                                val obj = JSONObject(loaded)
                                                obj.optString("fontFamily").takeIf { it.isNotBlank() }?.let {
                                                    selectedFont = it.replace(" Variable", "")
                                                }
                                                obj.optDouble("fontSize", Double.NaN).takeIf { !it.isNaN() && it > 0 }?.let {
                                                    fontSizePx = it
                                                }
                                                obj.optString("fillColor").ifBlank { obj.optString("inactiveColor") }
                                                    .takeIf { it.isNotBlank() }?.let { inactiveHex = it }
                                                activeHex = obj.optString("captionActiveColor").ifBlank { obj.optString("activeColor") }.ifBlank { inactiveHex }
                                                bgEnabled = obj.optBoolean("panelEnabled", obj.optBoolean("backgroundEnabled", false))
                                                isUpper = obj.optString("textTransform") != "none"
                                            }
                                        } else {
                                            selectedApiRawJson = null
                                            scope.launch {
                                                val raw = withContext(Dispatchers.IO) {
                                                    RemoteCatalogClient.fetchCaptionStyleSpecBlocking(item.id, item.revisionId)
                                                }
                                                if (raw != null && selectedApiItem?.id == item.id) {
                                                    selectedApiRawJson = raw
                                                    runCatching {
                                                        val obj = JSONObject(raw)
                                                        obj.optString("fontFamily").takeIf { it.isNotBlank() }?.let {
                                                            selectedFont = it.replace(" Variable", "")
                                                        }
                                                        obj.optDouble("fontSize", Double.NaN).takeIf { !it.isNaN() && it > 0 }?.let {
                                                            fontSizePx = it
                                                        }
                                                        obj.optString("fillColor").ifBlank { obj.optString("inactiveColor") }
                                                            .takeIf { it.isNotBlank() }?.let { inactiveHex = it }
                                                        activeHex = obj.optString("captionActiveColor").ifBlank { obj.optString("activeColor") }.ifBlank { inactiveHex }
                                                        bgEnabled = obj.optBoolean("panelEnabled", obj.optBoolean("backgroundEnabled", false))
                                                        isUpper = obj.optString("textTransform") != "none"
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                .padding(horizontal = 10.dp, vertical = 10.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(58.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                val bmp = renderedSwatch
                                if (bmp != null) {
                                    Image(
                                        bmp.asImageBitmap(),
                                        contentDescription = item.title,
                                        contentScale = ContentScale.Fit,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                } else {
                                    Text(
                                        CAPTION_PREVIEW_TWO_WORDS,
                                        color = palette.textPrimary.copy(alpha = 0.85f),
                                        fontSize = 18.sp,
                                        fontWeight = FontWeight.Bold,
                                        maxLines = 1
                                    )
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                item.title,
                                color = if (active) palette.textPrimary else palette.textMuted,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                } else {
                    items(highlightStyles, key = { "hl-${it.id}" }) { style ->
                        val active = selectedHighlight?.id == style.id
                        val bookmarked = store.bookmarkKey(CatalogKind.CAPTION_STYLE, style.id) in store.bookmarkedCatalogKeys
                        val styleJson = remember(style) { style.toPresetJson(fontFamily = style.fontFamily, fontSizePx = 54.0) }
                        var renderedSwatch by remember(styleJson) {
                            mutableStateOf(
                                StudioTextEffectRenderer.getCachedCaptionFrame(
                                    ctx, CAPTION_PREVIEW_TWO_WORDS, styleJson, 1
                                )
                            )
                        }
                        LaunchedEffect(styleJson) {
                            if (renderedSwatch == null) {
                                StudioTextEffectRenderer.renderCaptionFrame(
                                    ctx, CAPTION_PREVIEW_TWO_WORDS, styleJson, 1, 840.0, persistToDisk = true
                                ) { bmp -> if (bmp != null) renderedSwatch = bmp }
                            }
                        }
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(122.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(palette.surfaceRaised.copy(alpha = if (active) 0.94f else 0.58f))
                                .border(
                                    width = if (active) 1.6.dp else 0.75.dp,
                                    color = if (active) palette.accentPrimary else palette.borderDefault.copy(alpha = 0.55f),
                                    shape = RoundedCornerShape(12.dp)
                                )
                                .clickable {
                                    selectedHighlight = if (active) null else style
                                    selectedPlain = null
                                    selectedApiItem = null
                                    selectedApiRawJson = null
                                    if (!active) {
                                        selectedFont = style.fontFamily.replace(" Variable", "")
                                        fontSizePx = 54.0
                                    }
                                }
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(horizontal = 10.dp, vertical = 10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Center
                            ) {
                                Box(
                                    modifier = Modifier.fillMaxWidth().height(64.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    val bmp = renderedSwatch
                                    if (bmp != null) {
                                        Image(
                                            bmp.asImageBitmap(),
                                            contentDescription = style.name,
                                            contentScale = ContentScale.Fit,
                                            modifier = Modifier.fillMaxSize()
                                        )
                                    } else {
                                        HighlightCardPreview(style)
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    style.name,
                                    color = if (active) palette.textPrimary else palette.textMuted,
                                    fontSize = 11.sp,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Icon(
                                imageVector = if (bookmarked) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                contentDescription = if (bookmarked) "Remove bookmark" else "Bookmark style",
                                tint = if (bookmarked) palette.accentPrimary else palette.textMuted.copy(alpha = 0.7f),
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .padding(6.dp)
                                    .size(20.dp)
                                    .clickable {
                                        store.toggleBookmark(
                                            CatalogItem(
                                                id = style.id,
                                                kind = CatalogKind.CAPTION_STYLE,
                                                title = style.name,
                                                category = "highlight",
                                                revisionId = "v1",
                                                contentHash = "",
                                                colorSeedHex = 0xFF1E293BL
                                            )
                                        )
                                    }
                            )
                        }
                    }
                }
            }

            // Sticky bottom container — shown ONLY when a caption is selected (or editing an existing cue).
            AnimatedVisibility(
                visible = showDock,
                enter = slideInVertically { it } + fadeIn(),
                exit = slideOutVertically { it } + fadeOut()
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(if (isDark) palette.surfaceCard else Color.White)
                        .border(0.75.dp, palette.borderDefault.copy(alpha = 0.5f))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(9.dp)
                ) {
                    CaptionLivePreviewStage(
                        text = previewSampleText,
                        styleJson = resolvedStyleJson,
                        badgeLabel = resolvedStyleLabel,
                        accent = palette.accentPrimary,
                        isAnimated = styleCategory == CaptionStyleCategory.HIGHLIGHT
                    )

                    if (editingCaption == null) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(40.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(palette.surfaceRaised)
                                .padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Movie,
                                contentDescription = null,
                                tint = palette.accentPrimary,
                                modifier = Modifier.size(16.dp)
                            )
                            Text(
                                selectedSourceClip?.name ?: "No audible clip selected",
                                color = if (selectedSourceClip == null) palette.textMuted else palette.textPrimary,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = palette.surfaceCard,
                                border = androidx.compose.foundation.BorderStroke(0.8.dp, palette.borderDefault.copy(alpha = 0.7f)),
                                modifier = Modifier.clickable { showModelSheet = true }
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Tune,
                                        contentDescription = "Change model",
                                        tint = palette.textPrimary,
                                        modifier = Modifier.size(13.dp)
                                    )
                                    Text(
                                        text = if (whisperInstalled) whisperModelId.replaceFirstChar { it.uppercase() } else "Models",
                                        color = palette.textPrimary,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }

                    val isEnabled = when {
                        editingCaption != null -> true
                        !whisperInstalled -> true
                        else -> selectedSourceClip != null && !whisperTranscribing
                    }
                    Button(
                        shape = RoundedCornerShape(11.dp),
                        elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp),
                        enabled = isEnabled,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = palette.accentPrimary,
                            contentColor = palette.accentOnPrimary,
                            disabledContainerColor = palette.textMuted.copy(alpha = 0.32f),
                            disabledContentColor = palette.textMuted
                        ),
                        modifier = Modifier.fillMaxWidth().height(44.dp),
                        onClick = {
                            when {
                                editingCaption != null -> {
                                    store.updateCaptionCue(
                                        editingCaption.id, null, resolvedStyleLabel, resolvedStyleJson,
                                        applyStyleToAll = false
                                    )
                                    store.activeSheet = EditorSheet.NONE
                                }
                                whisperInstalled -> runGenerate()
                                else -> showModelSheet = true
                            }
                        }
                    ) {
                        when {
                            whisperTranscribing -> {
                                CircularProgressIndicator(
                                    color = palette.accentOnPrimary,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(Modifier.width(8.dp))
                                Text("Generating captions…", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            }
                            editingCaption != null -> {
                                Icon(Icons.Rounded.Check, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(7.dp))
                                Text("Save Caption", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            }
                            whisperInstalled -> {
                                Icon(Icons.Rounded.GraphicEq, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(7.dp))
                                Text("Generate captions", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            }
                            else -> {
                                Icon(Icons.Rounded.Tune, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(7.dp))
                                Text("Manage model", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }

                    if (whisperTranscribing) {
                        androidx.compose.material3.TextButton(
                            onClick = { WhisperModelManager.cancelTranscription() },
                            modifier = Modifier.align(Alignment.CenterHorizontally)
                        ) {
                            Text("Cancel generation", color = palette.danger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    statusBanner?.let { banner ->
                        Text(banner, color = palette.textMuted, fontSize = 10.5.sp, maxLines = 2)
                    }
                    (whisperError ?: store.captionGenerationError)?.takeIf { it.isNotBlank() }?.let { err ->
                        Text(err, color = palette.danger, fontSize = 10.5.sp, maxLines = 2)
                    }
                }
            }
        }
    }

    if (showModelSheet) {
        CaptionModelManagementSheet(
            palette = palette,
            selectedModelId = whisperModelId,
            downloading = whisperDownloading,
            progress = whisperProgress,
            downloadStatus = whisperDlStatus,
            error = whisperError,
            onSelectModel = { id ->
                whisperModelId = id
                whisperInstalled = WhisperModelManager.isInstalled(ctx, id)
                whisperError = null
            },
            onDownload = { id ->
                whisperModelId = id
                whisperDownloading = true
                whisperProgress = 0f
                whisperDlStatus = "Connecting…"
                whisperError = null
                scope.launch {
                    val res = WhisperModelManager.downloadModel(ctx, id) { pct, lbl ->
                        whisperProgress = pct
                        whisperDlStatus = lbl
                    }
                    whisperDownloading = false
                    res.onSuccess {
                        whisperInstalled = true
                        whisperDlStatus = ""
                    }.onFailure { err ->
                        whisperDlStatus = ""
                        if (err.message != "Download cancelled") {
                            whisperError = err.message ?: "Download failed."
                        }
                    }
                }
            },
            onCancel = {
                WhisperModelManager.cancelDownload()
                whisperDownloading = false
                whisperDlStatus = ""
            },
            onDelete = { id ->
                WhisperModelManager.deleteModel(ctx, id)
                whisperInstalled = WhisperModelManager.isInstalled(ctx, whisperModelId)
            },
            onDismiss = { showModelSheet = false }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CaptionModelManagementSheet(
    palette: ClypraPalette,
    selectedModelId: String,
    downloading: Boolean,
    progress: Float,
    downloadStatus: String,
    error: String?,
    onSelectModel: (String) -> Unit,
    onDownload: (String) -> Unit,
    onCancel: () -> Unit,
    onDelete: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val ctx = LocalContext.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = if (palette.isDark) palette.surfaceCard else Color.White,
        shape = RoundedCornerShape(topStart = ClypraRadius.sheet, topEnd = ClypraRadius.sheet),
        dragHandle = { SheetDragHandlePill() }
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 18.dp)
                .padding(bottom = 22.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(13.dp))
                        .background(palette.accentPrimary.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Rounded.GraphicEq, contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(20.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Caption models", color = palette.textPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text("Download a speech model to generate captions on this device.", color = palette.textMuted, fontSize = 11.sp)
                }
                Box(
                    modifier = Modifier.size(32.dp).clip(CircleShape).background(palette.surfaceRaised).clickable { onDismiss() },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.Close), contentDescription = "Close", tint = palette.textPrimary, modifier = Modifier.size(15.dp))
                }
            }

            WhisperModelCatalog.models.forEach { spec ->
                val installed = WhisperModelManager.isInstalled(ctx, spec.id)
                val selected = selectedModelId == spec.id
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(13.dp))
                        .background(palette.surfaceRaised.copy(alpha = 0.72f))
                        .border(0.8.dp, palette.borderDefault.copy(alpha = 0.65f), RoundedCornerShape(13.dp))
                        .padding(13.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier
                                .weight(1f)
                                .clickable(enabled = !downloading) { onSelectModel(spec.id) }
                        ) {
                            Icon(
                                imageVector = if (selected) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked,
                                contentDescription = null,
                                tint = if (selected) palette.accentPrimary else palette.textMuted,
                                modifier = Modifier.size(20.dp)
                            )
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(spec.label, color = palette.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                                Text(
                                    if (installed) "${WhisperModelManager.installedBytesLabel(ctx, spec.id) ?: "Ready"} · works offline" else spec.subtitle,
                                    color = palette.textMuted, fontSize = 10.5.sp
                                )
                            }
                        }
                        when {
                            installed -> {
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        "Delete",
                                        color = palette.textMuted,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.clickable { onDelete(spec.id) }.padding(6.dp)
                                    )
                                    Surface(
                                        color = if (selected) palette.accentPrimary else palette.accentPrimary.copy(alpha = 0.14f),
                                        shape = CircleShape,
                                        modifier = Modifier.height(34.dp).clip(CircleShape).clickable {
                                            onSelectModel(spec.id)
                                            onDismiss()
                                        }
                                    ) {
                                        Box(Modifier.padding(horizontal = 13.dp), contentAlignment = Alignment.Center) {
                                            Text(
                                                if (selected) "Selected" else "Use",
                                                color = if (selected) palette.accentOnPrimary else palette.accentPrimary,
                                                fontSize = 11.sp, fontWeight = FontWeight.Bold
                                            )
                                        }
                                    }
                                }
                            }
                            downloading && selected -> {
                                Text(
                                    "Cancel",
                                    color = palette.danger,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.clickable { onCancel() }.padding(6.dp)
                                )
                            }
                            else -> {
                                Surface(
                                    color = palette.accentPrimary,
                                    shape = CircleShape,
                                    modifier = Modifier.height(34.dp).clip(CircleShape).clickable(enabled = !downloading) { onDownload(spec.id) }
                                ) {
                                    Row(
                                        Modifier.padding(horizontal = 12.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                                    ) {
                                        Icon(Icons.Rounded.Download, contentDescription = null, tint = palette.accentOnPrimary, modifier = Modifier.size(14.dp))
                                        Text("Download", color = palette.accentOnPrimary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    }
                                }
                            }
                        }
                    }
                    if (downloading && selected) {
                        LinearProgressIndicator(
                            progress = { progress.coerceIn(0.02f, 1f) },
                            color = palette.accentPrimary,
                            trackColor = palette.borderDefault.copy(alpha = 0.4f),
                            modifier = Modifier.fillMaxWidth().height(5.dp).clip(CircleShape)
                        )
                        Text(downloadStatus.ifEmpty { "Preparing download…" }, color = palette.textMuted, fontSize = 10.sp)
                    }
                }
            }

            error?.takeIf { it.isNotBlank() }?.let {
                Text(it, color = palette.danger, fontSize = 11.sp)
            }
        }
    }
}

private fun parseCssColor(raw: String?, fallback: Color): Color {
    if (raw.isNullOrBlank()) return fallback
    val trimmed = raw.trim()
    if (trimmed.startsWith("#")) {
        return runCatching { Color(android.graphics.Color.parseColor(trimmed)) }.getOrDefault(fallback)
    }
    if (trimmed.startsWith("rgba(", ignoreCase = true) || trimmed.startsWith("rgb(", ignoreCase = true)) {
        val parts = trimmed.substringAfter("(").substringBefore(")").split(",").map { it.trim() }
        if (parts.size >= 3) {
            val r = parts[0].toIntOrNull()?.coerceIn(0, 255) ?: return fallback
            val g = parts[1].toIntOrNull()?.coerceIn(0, 255) ?: return fallback
            val b = parts[2].toIntOrNull()?.coerceIn(0, 255) ?: return fallback
            val a = parts.getOrNull(3)?.toFloatOrNull()?.coerceIn(0f, 1f) ?: 1f
            return Color(red = r / 255f, green = g / 255f, blue = b / 255f, alpha = a)
        }
    }
    return fallback
}

@Composable
private fun CaptionLivePreviewStage(
    text: String,
    styleJson: String,
    badgeLabel: String,
    accent: Color,
    isAnimated: Boolean
) {
    val ctx = LocalContext.current
    val words = remember(text) { text.trim().split(Regex("\\s+")).filter { it.isNotEmpty() } }
    val key = remember(text, styleJson, isAnimated) { "${text.hashCode()}||${styleJson.hashCode()}||$isAnimated" }
    var activeIdx by remember(key) { mutableIntStateOf(0) }
    val safeIdx = if (!isAnimated || words.isEmpty()) -1 else (activeIdx % words.size)
    var lastBmp by remember(key) {
        mutableStateOf(StudioTextEffectRenderer.getCachedCaptionFrame(ctx, text, styleJson, safeIdx))
    }

    LaunchedEffect(key) {
        if (!isAnimated) {
            // Plain captions never animate or scale active words.
            StudioTextEffectRenderer.renderCaptionFrame(
                ctx, text, styleJson, -1, 1.0, persistToDisk = true
            ) { bmp -> if (bmp != null) lastBmp = bmp }
            return@LaunchedEffect
        }
        val count = words.size.coerceAtLeast(1)
        while (true) {
            val idx = activeIdx % count
            val hit = StudioTextEffectRenderer.getCachedCaptionFrame(ctx, text, styleJson, idx)
            if (hit != null) {
                lastBmp = hit
            } else {
                StudioTextEffectRenderer.renderCaptionFrame(
                    ctx, text, styleJson, idx, count * 420.0, persistToDisk = idx == minOf(1, count - 1)
                ) { bmp -> if (bmp != null) lastBmp = bmp }
            }
            delay(420L)
            activeIdx = (idx + 1) % count
        }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(122.dp)
            .clip(RoundedCornerShape(12.dp))
            .border(0.75.dp, Color.White.copy(alpha = 0.1f), RoundedCornerShape(12.dp))
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val c1 = Color(0xFF0F1620)
            val c2 = Color(0xFF192330)
            drawRect(c1)
            val tile = 10.dp.toPx()
            for (r in 0..kotlin.math.ceil(size.height / tile).toInt()) {
                for (c in 0..kotlin.math.ceil(size.width / tile).toInt()) {
                    if ((r + c) % 2 == 1) drawRect(c2, Offset(c * tile, r * tile), Size(tile, tile))
                }
            }
        }
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(start = 12.dp, end = 12.dp, top = 9.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "CAPTION PREVIEW",
                    color = Color.White.copy(alpha = 0.55f),
                    fontSize = 8.5.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.6.sp
                )
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier
                        .clip(CircleShape)
                        .background(accent.copy(alpha = 0.14f))
                        .padding(horizontal = 8.dp, vertical = 2.5.dp)
                ) {
                    Text(badgeLabel, color = accent, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                }
            }
            Box(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center
            ) {
                val bmp = lastBmp
                if (bmp != null) {
                    Image(
                        bmp.asImageBitmap(),
                        contentDescription = text,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Text(
                        text,
                        color = Color.White.copy(alpha = 0.85f),
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                        maxLines = 2
                    )
                }
            }
        }
    }
}
